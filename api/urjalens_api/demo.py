"""Deterministic daily snapshot, durable engine cache and bounded request LRU.

``python -m urjalens_api.demo`` builds the snapshot and its cache for the
configured clock (DEMO_AT / DEMO_TODAY / DB_PATH / DATA_DIR) and exits; the
Dockerfile uses it to bake the cache into the image.
"""
from collections import OrderedDict
from dataclasses import asdict
from datetime import date, timedelta
from hashlib import sha256
import json
import logging
from pathlib import Path
import pickle
import threading
from time import perf_counter
import numpy as np
import pandas as pd
import urjalens
from urjalens.config import DEFAULT, ROUND1_TARIFF, proposed_bands_config
from urjalens.store import Store
from .jsonsafe import jsonsafe
from .settings import APP_VERSION, ROOT, Settings

log = logging.getLogger(__name__)
TZ = "Asia/Kolkata"
# 6: WP-N3 payload (bridge, owner inputs, proposed bands, residual open access,
# twin phase statistics and demo heat, UCI holdout, heat-log production status).
CACHE_VERSION = 6
# Store meta key prefixes of persisted build-time caches.
SENSITIVITY_META = "engine.sensitivity"
OVERVIEW_META = "engine.overview"
OVERVIEW_CACHE_VERSION = 2
# Engine cache files kept beside the database (the current one plus one older).
CACHE_FILES_KEPT = 2
# Keep the exact order used for the engine source hash without eagerly importing
# heavy submodules (scipy.signal, scipy.optimize, etc.) on warm starts.
_ENGINE_DIR = Path(urjalens.__file__).resolve().parent
_ENGINE_MODULES = (
    "aggregate", "annual", "carbon", "cycle", "detectives", "heats", "mv",
    "realdata", "renewables", "scheduler", "store", "tariff", "twin", "uncertainty",
)
_OVERVIEW_SOURCE_HASH: str | None = None


def __getattr__(name: str):
    # Preserve module-level attribute access (e.g. demo.scheduler in tests) lazily.
    if name in _ENGINE_MODULES:
        import importlib
        module = importlib.import_module(f"urjalens.{name}")
        globals()[name] = module
        return module
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def _normalised_bytes(path: Path) -> bytes:
    """Normalise line endings so Windows CRLF checkouts and Linux LF archives hash identically."""
    return path.read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def _overview_source_hash() -> str:
    global _OVERVIEW_SOURCE_HASH
    if _OVERVIEW_SOURCE_HASH is None:
        digest = sha256()
        api_dir = Path(__file__).resolve().parent
        for path in (
            _ENGINE_DIR / "config.py",
            _ENGINE_DIR / "model.py",
            api_dir / "services.py",
            api_dir / "schemas.py",
            api_dir / "bot_data.py",
        ):
            digest.update(_normalised_bytes(path))
        _OVERVIEW_SOURCE_HASH = digest.hexdigest()[:16]
    return _OVERVIEW_SOURCE_HASH


class _CachedFinding:
    """Minimal read-only stand-in for ``urjalens.model.Finding`` hydrated from the baked overview cache."""
    __slots__ = ("id", "_data")

    def __init__(self, data: dict):
        self.id = data["id"]
        self._data = data

    def to_dict(self) -> dict:
        return dict(self._data)


def parse_demo_at(value):
    """DEMO_AT as an IST minute; it must carry an explicit UTC offset."""
    ts = pd.Timestamp(value)
    if pd.isna(ts) or ts.tzinfo is None:
        raise ValueError("DEMO_AT must be an ISO 8601 timestamp with an offset, e.g. 2026-11-28T20:05:00+05:30")
    return ts.tz_convert(TZ).floor("min")


def gated_mv_fit(complete):
    """The M&V fit the /api/mv route and the boot snapshot share: the engine's
    guarded path ``mv.gated_savings`` (coverage gate, fit, chronological holdout,
    verification at each day's energy rate).

    ``complete`` holds complete calendar days only. Never raises on bad data;
    returns status ``insufficient_data`` with a reason instead. ``model`` is the
    engine ``BaselineModel`` (``None`` when the fit failed).
    """
    from urjalens import mv
    complete = complete.reset_index(drop=True)
    usable_mask, _ = mv.coverage_gate(complete)
    usable = complete.loc[usable_mask] if len(complete) else complete
    phase = usable["phase"] if "phase" in usable else pd.Series(dtype=object)
    baseline, report = usable.loc[phase == "baseline"], usable.loc[phase == "reporting"]
    gated = mv.gated_savings(complete, holdout=True)
    model = mv.BaselineModel(**gated["model"]) if gated["model"] else None
    return dict(complete=complete, usable_mask=usable_mask, excluded=gated["excluded_days"], baseline=baseline, report=report,
                model=model, verified=gated["verified"], status=gated["status"],
                reason=None if gated["status"] == "ok" else gated["reason"], exclusions=gated["exclusions"],
                holdout=gated["holdout"], kwh_band_90=gated["kwh_band_90"], kwh_range_90=gated["kwh_range_90"])


def next_production_day(day):
    """The first day after ``day`` that is not a weekly off day (Sunday in the demo)."""
    day = day + timedelta(days=1)
    while day.weekday() == 6:
        day += timedelta(days=1)
    return day


class DemoStore(Store):
    def reset_demo(self):
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM actions")
            self._conn.execute("DELETE FROM messages")
            self._conn.execute("DELETE FROM meta WHERE key LIKE 'bot.%' OR key LIKE 'lang:%'")


class DemoState:
    def __init__(self, settings: Settings, today: date | None = None, cfg=DEFAULT):
        started = perf_counter()
        self.settings, self.cfg = settings, cfg
        self.frozen_at = parse_demo_at(settings.demo_at) if settings.demo_at else None
        if today is None:
            if self.frozen_at is not None:
                today = self.frozen_at.date()
            elif settings.demo_today:
                today = date.fromisoformat(settings.demo_today)
            else:
                today = pd.Timestamp.now(tz=TZ).date()
        self.today = today
        self.lock = threading.RLock()
        self.cache = OrderedDict()
        self.closed = False
        # The scheduler sensitivity table (about 17 s) is computed once per
        # snapshot, outside the request lock, and persisted in the store.
        self._sensitivity = None
        self._sensitivity_lock = threading.Lock()
        path = Path(settings.db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.store = DemoStore(path)
        # Include source hashes (LF-normalised) so a deployment cannot reuse obsolete calculations
        # and Windows CRLF checkouts match Linux LF archives and Docker images.
        source = b"".join(_normalised_bytes(_ENGINE_DIR / f"{name}.py") for name in _ENGINE_MODULES)
        key = sha256((str(self.today) + json.dumps(asdict(cfg), sort_keys=True) + str(CACHE_VERSION)).encode() + source).hexdigest()
        cache_path = path.with_name(path.name + f".{key[:16]}.cache")
        self.cache_path = cache_path
        self.warm = False
        if cache_path.exists() and self.store.get_meta("demo_key") == key:
            try:
                # Local application-owned cache only; never an uploaded file.
                with cache_path.open("rb") as stream:
                    payload = pickle.load(stream)
                self.warm = True
            except (OSError, EOFError, pickle.UnpicklingError):
                log.exception("Discarding incomplete demo cache")
        if not self.warm:
            payload = self._build()
            self.store.write_readings(payload["dataset"].readings)
            for table, frame in (("heats", payload["heats"]), ("heat_log", payload["dataset"].heat_log), ("events", payload["dataset"].events), ("phases", payload["dataset"].phases), ("daily", payload["daily"])):
                self.store.write_table(table, frame)
            temporary = cache_path.with_suffix(".tmp")
            with temporary.open("wb") as stream:
                pickle.dump(payload, stream, protocol=pickle.HIGHEST_PROTOCOL)
            temporary.replace(cache_path)
            self.store.set_meta("demo_key", key)
            self._cap_cache_files(path, cache_path)
        self.__dict__.update(payload)
        self.key = key
        # Durable ingest overlays survive same-day restarts without rerunning MC.
        ingested = self.warm and self.store.get_meta("ingest_key") == key
        logged = self.warm and self.store.get_meta("operator_log_key") == key
        if ingested:
            self.dataset.readings = self.store.read_readings(self.dataset.readings.index[0], self.dataset.readings.index[-1] + pd.Timedelta(minutes=1))
        if logged:
            self.dataset.heat_log = self.store.read_table("heat_log")
        if ingested or logged:
            self.refresh()
        else:
            self.revision = self._revision()
        self.startup_ms = (perf_counter() - started) * 1000
        log.info("Demo startup %s today=%s clock=%s revision=%s %.1f ms", "warm" if self.warm else "cold", self.today,
                 self.clock_mode, self.revision, self.startup_ms)

    @staticmethod
    def _cap_cache_files(path, current):
        """Delete older engine caches for this database beyond CACHE_FILES_KEPT."""
        files = sorted(path.parent.glob(path.name + ".*.cache"), key=lambda p: p.stat().st_mtime, reverse=True)
        kept = [current] + [f for f in files if f != current][:CACHE_FILES_KEPT - 1]
        for stale in files:
            if stale not in kept:
                try:
                    stale.unlink()
                except OSError:
                    log.warning("Could not delete stale cache %s", stale.name)

    def _build(self):
        from urjalens import (aggregate, annual, detectives, heats, realdata, renewables, scheduler, twin, uncertainty)
        began = perf_counter()
        ds = twin.generate(self.cfg, end_date=self.today)
        matched = heats.match_heat_log(heats.detect_heats(ds.readings.furnace, self.cfg.plant.furnace_power_kw), ds.heat_log)
        # Production status from the calendar and the operator heat log (R2SOL07).
        daily = aggregate.daily_summary(ds.readings, matched, ds.phases, self.cfg, heat_log=ds.heat_log)
        # Same gated fit as /api/mv (R2SOL07): complete days before the snapshot day only.
        fit = gated_mv_fit(daily.loc[daily.date < self.today])
        model, verified, mv_status = fit["model"], fit["verified"], fit["status"]
        findings = detectives.run_detectives(ds.readings, matched, self.cfg, ds.readings.index[0], ds.readings.index[-1] + pd.Timedelta(minutes=1))
        uci = realdata.load_uci_steel(ROOT / "data/public/uci_steel_industry/Steel_industry_data.csv")
        uci_result = realdata.analyse_uci(uci, self.cfg)
        # Daily fit on the first 270 days with the chronological holdout (R2-D11).
        uci_result["mv"] = realdata.uci_mv(uci, self.cfg)
        reporting = daily.loc[daily.phase == "reporting"]
        report_start = pd.Timestamp(reporting.date.iloc[0], tz=TZ)
        load = ds.readings.loc[ds.readings.index >= report_start, "incomer_kw"].resample("15min").mean()
        missing_slots = int(load.isna().sum())
        load = load.fillna(load.groupby(load.index.hour * 60 + load.index.minute).transform("mean")).fillna(load.mean())
        solar = renewables.solar_sweep(load, self.cfg)
        solar["assumptions"].append(f"Representative modelled load: {missing_slots} missing 15-minute slots filled with reporting time-of-day means; meter/M&V data are not filled this way.")
        round1 = annual.round1_results(self.cfg)
        tn = annual.tn_results(self.cfg)
        # ToD bridge (R2SOL03, R2A19), cooling after-run sensitivity and the proposed
        # peak bands as an annual scenario (not ordered; never the live preset).
        bridge = annual.scheduler_bridge(self.cfg)
        cooling_sensitivity = annual.cooling_after_run_sensitivity(self.cfg)
        proposed_cfg = proposed_bands_config(self.cfg)
        proposed = annual.tn_results(proposed_cfg)
        tn_proposed = dict(tariff=proposed_cfg.tariff.name, status=proposed_cfg.tariff.status, summary=proposed["summary"],
                           measures=proposed["measures"], provenance="modelled")
        mc = uncertainty.monte_carlo(self.cfg, draws=5000)
        tor = uncertainty.tornado(self.cfg)
        inp = scheduler.inputs_from_config(self.cfg, self.today)
        result = scheduler.optimise(inp)
        from urjalens.dp import schedule_heats_dp
        from urjalens.tariff import tod_multiplier
        # MILP = DP on the flat hourly Round-1 case, for both the live and Round-1 tariffs.
        checks = []
        for tariff in (self.cfg.tariff, ROUND1_TARIFF):
            hi = scheduler.inputs_from_config(self.cfg, self.today, slot_minutes=60, heat_slots=1, furnace_kw=922.5, power_factor=1,
                                              base_load_kw=np.zeros(16), contract_demand_kva=5000, tariff=tariff, baseline_starts=[])
            hr = scheduler.optimise(hi)
            cost = lambda h, hi=hi: hi.furnace_kw * hi.tariff.energy_rs_per_unit * tod_multiplier(h, hi.tariff)
            dp = schedule_heats_dp(12, cost, 4, 5, 6, 22)
            checks.append(bool(abs(hr.cost_rs - sum(map(cost, dp))) < 1e-6))
        payload = dict(dataset=ds, heats=matched, daily=daily, model=model, verified=verified, mv_status=mv_status,
            full_findings=findings, uci=uci_result, solar=solar, round1=round1, tn=tn, mc=mc, tornado=tor,
            detection=heats.score_detection(matched, ds.truth_heats),
            detective_scores=detectives.score_detectives(findings, ds.events),
            scheduler_validation=dict(milp_equals_dp=all(checks), cases_checked=len(checks), production_solve_ms=result.solve_ms,
                                      production_status=result.status, reference_feasible=result.reference_feasible,
                                      heat_cycle_minutes=inp.heat_slots * inp.slot_minutes, slot_minutes=inp.slot_minutes),
            # Open access dispatched against the residual reporting load (R2SOL18): with
            # no rooftop, and after the recommended rooftop system's self-use.
            open_access=renewables.open_access(tn["urjalens"]["annual_kwh"], self.cfg.plant.contract_demand_kva, self.cfg,
                                               load_kw=load, rooftop_kwp=0.0),
            open_access_after_rooftop=renewables.open_access(tn["urjalens"]["annual_kwh"], self.cfg.plant.contract_demand_kva, self.cfg,
                                                             load_kw=load, rooftop_kwp=float(solar["recommended_kwp"] or 0.0)),
            bridge=bridge, cooling_sensitivity=cooling_sensitivity, tn_proposed=tn_proposed,
            phase_statistics=twin.phase_statistics(ds), demo_heat=twin.demo_heat(ds),
            fuel_switch=renewables.fuel_switch(self.cfg.plant.production_days_per_year * self.cfg.plant.heats_per_day * self.cfg.plant.tonnes_per_heat, self.cfg),
            water=renewables.water_savings(max(0, 24 - (self.cfg.plant.shift_end_hour - self.cfg.plant.shift_start_hour) - self.cfg.urjalens.cooling_after_run_h), self.cfg))
        log.info("Engine build %.1f ms", (perf_counter() - began) * 1000)
        return payload

    def refresh(self):
        from urjalens import aggregate, heats
        self.heats = heats.match_heat_log(heats.detect_heats(self.dataset.readings.furnace, self.cfg.plant.furnace_power_kw), self.dataset.heat_log)
        self.daily = aggregate.daily_summary(self.dataset.readings, self.heats, self.dataset.phases, self.cfg, heat_log=self.dataset.heat_log)
        fit = gated_mv_fit(self.daily.loc[self.daily.date < self.today])
        self.model, self.verified, self.mv_status = fit["model"], fit["verified"], fit["status"]
        self.cache.clear()
        self.revision = self._revision()

    def _revision(self):
        """Stable id of the data a response was computed from.

        Hashes the dataset generation key (snapshot day, config, engine sources,
        cache version), the heat-log state, the readings (ingest overlays) and the
        app version. PDFs, plans and share links carry it.
        """
        digest = sha256(f"{self.key}|{APP_VERSION}|".encode())
        log_frame = self.dataset.heat_log
        digest.update(pd.util.hash_pandas_object(log_frame.astype(str), index=False).to_numpy().tobytes())
        digest.update(pd.util.hash_pandas_object(self.dataset.readings, index=True).to_numpy().tobytes())
        return "r" + digest.hexdigest()[:15]

    @property
    def clock_mode(self):
        if self.frozen_at is not None:
            return "frozen"
        return "date" if self.settings.demo_today else "live"

    def dispatch_now(self):
        """The authoritative clock for plan expiry: the frozen clock when set."""
        return self.now()

    def now(self, at=None):
        if at is None:
            if self.frozen_at is not None:
                return min(self.frozen_at, self.dataset.readings.index[-1])
            return min(pd.Timestamp.now(tz=TZ).floor("min"), self.dataset.readings.index[-1])
        ts = pd.Timestamp(at)
        if pd.isna(ts) or ts.tzinfo is None:
            raise ValueError("at must be an ISO timestamp with a timezone offset")
        ts = ts.tz_convert(TZ).floor("min")
        if not self.dataset.readings.index[0] <= ts <= self.dataset.readings.index[-1]:
            raise ValueError("at must lie within the demo data range")
        if self.frozen_at is not None and ts > self.frozen_at:
            raise ValueError(f"at must not be later than the frozen demo clock DEMO_AT={self.frozen_at.isoformat()}")
        return ts

    def clock(self):
        return dict(mode=self.clock_mode, at=self.now().isoformat(),
                    demo_at=self.frozen_at.isoformat() if self.frozen_at is not None else None,
                    demo_today=str(self.today) if self.clock_mode != "live" else None)

    @property
    def plan_day(self):
        """The default Scheduler day: the next production day after the snapshot day."""
        return next_production_day(self.today)

    def sensitivity_key(self):
        """Store key of the sensitivity table. Its inputs are the config, the plan day
        and the static base-load forecast, so the snapshot key (which hashes the
        config, the engine sources and the day) identifies it; readings and heat-log
        edits do not change it."""
        return f"{SENSITIVITY_META}|{self.key[:16]}|{self.plan_day}"

    def overview_key(self, now):
        """Store key of the baked session-independent overview payload.

        Tied to ``self.revision`` (which hashes the 14 engine sources, config values,
        snapshot day, cache version, readings and heat log), plus ``config.py`` and
        ``services.py`` source hashes and the exact clock instant ``now``.
        """
        return f"{OVERVIEW_META}|v{OVERVIEW_CACHE_VERSION}|{self.revision}|{now.isoformat()}|{_overview_source_hash()}"

    def hydrate_overview(self, now) -> bool:
        """Populate the in-memory request LRU from a matching baked overview entry.

        Session action overlays are still applied dynamically by ``services.overview``.
        """
        with self.lock:
            if ("overview", now) in self.cache and ("findings", now, "24h") in self.cache:
                return True
        stored = self.store.get_meta(self.overview_key(now))
        if not isinstance(stored, dict):
            return False
        if stored.get("revision") != self.revision or stored.get("now") != now.isoformat():
            return False
        payload = stored.get("overview")
        findings_24h = stored.get("findings_24h")
        if not isinstance(payload, dict) or not isinstance(findings_24h, list):
            return False
        with self.lock:
            self.cache.setdefault(("overview", now), payload)
            self.cache.setdefault(("findings", now, "24h"), [_CachedFinding(item) for item in findings_24h])
        return True

    def bake_overview(self, now=None) -> dict:
        """Compute and persist the session-independent overview payload and 24h
        findings for ``now`` so the first ``GET /api/overview`` after a cold start
        does not re-run the MILP solver, M&V regression, passport or detectives."""
        from . import services
        now = self.now() if now is None else now
        key = self.overview_key(now)
        stored = self.store.get_meta(key)
        if (isinstance(stored, dict) and stored.get("revision") == self.revision
                and stored.get("now") == now.isoformat() and isinstance(stored.get("overview"), dict)
                and isinstance(stored.get("findings_24h"), list)):
            return {"cache": "stored", "computed_ms": 0}
        started = perf_counter()
        services.overview(self, now)
        with self.lock:
            payload = self.cache.get(("overview", now))
            raw_24h = self.cache.get(("findings", now, "24h"))
        if not isinstance(payload, dict) or raw_24h is None:
            return {"cache": "skipped", "computed_ms": round((perf_counter() - started) * 1000)}
        findings_24h = [f.to_dict() if hasattr(f, "to_dict") else dict(f) for f in raw_24h]
        self.store.set_meta(key, jsonsafe({
            "revision": self.revision,
            "now": now.isoformat(),
            "overview": payload,
            "findings_24h": findings_24h,
        }))
        ms = round((perf_counter() - started) * 1000)
        log.info("Overview cache baked in %.1f ms (revision=%s)", ms, self.revision)
        return {"cache": "computed", "computed_ms": ms}

    def sensitivity(self, compute=True):
        """``scheduler.sensitivity`` for the default plan day, computed at most once.

        Order: in-memory copy, then the copy persisted in the store (written by the
        first computation or by the ``python -m urjalens_api.demo`` prebuild), then
        a computation (about 17 s) under a dedicated lock, so concurrent first
        callers wait for one run and never hold the request lock. ``compute=False``
        returns ``None`` instead of computing.
        """
        key = self.sensitivity_key()
        current = self._sensitivity
        if current is not None and current.get("cache_key") == key:
            return current
        # Callers that must not wait (they may hold the request lock) skip a running computation.
        if not self._sensitivity_lock.acquire(blocking=compute):
            return None
        try:
            if self._sensitivity is not None and self._sensitivity.get("cache_key") == key:
                return self._sensitivity
            stored = self.store.get_meta(key)
            if isinstance(stored, dict) and stored.get("rows"):
                self._sensitivity = {**stored, "cache": "stored"}
                return self._sensitivity
            if not compute:
                return None
            from urjalens import scheduler
            started = perf_counter()
            result = scheduler.sensitivity(self.cfg, self.plan_day)
            result = jsonsafe({**result, "cache_key": key, "computed_ms": round((perf_counter() - started) * 1000),
                               "base_load": "Static after-practice base-load forecast (inputs_from_config), as in the annual model"})
            self.store.set_meta(key, result)
            self._sensitivity = {**result, "cache": "computed"}
            log.info("Scheduler sensitivity computed in %.1f s", result["computed_ms"] / 1000)
            return self._sensitivity
        finally:
            self._sensitivity_lock.release()

    def cached(self, key, factory):
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
            value = factory()
            self.cache[key] = value
            while len(self.cache) > 96:
                self.cache.popitem(last=False)
            return value

    def close(self):
        """Release a retired snapshot: its request cache and its SQLite connection."""
        with self.lock:
            if self.closed:
                return
            self.closed = True
            self.cache.clear()
            self.store.close()


def main():
    """Build (or load) the snapshot for the configured clock and print the timing."""
    settings = Settings()
    logging.basicConfig(level=settings.log_level.upper())
    state = DemoState(settings)
    try:
        # Bake the scheduler sensitivity table and default overview payload into the store.
        table = state.sensitivity()
        ov = state.bake_overview()
        print(json.dumps(dict(warm=state.warm, today=str(state.today), clock=state.clock(), revision=state.revision,
                              startup_ms=round(state.startup_ms), cache=state.cache_path.name,
                              sensitivity=table.get("cache"), sensitivity_ms=table.get("computed_ms"),
                              overview=ov.get("cache"), overview_ms=ov.get("computed_ms"))))
    finally:
        state.close()


if __name__ == "__main__":
    main()
