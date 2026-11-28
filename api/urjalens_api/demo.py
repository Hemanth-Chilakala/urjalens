"""Deterministic daily snapshot, durable engine cache and bounded request LRU."""
from collections import OrderedDict
from dataclasses import asdict
from datetime import date
from hashlib import sha256
import json
import logging
from pathlib import Path
import pickle
import threading
from time import perf_counter
import numpy as np
import pandas as pd
from urjalens import (aggregate, annual, carbon, cycle, detectives, heats, mv, realdata, renewables, scheduler,
                      store as store_module, tariff, twin, uncertainty)
from urjalens.config import DEFAULT, ROUND1_TARIFF
from urjalens.store import Store
from .settings import ROOT, Settings

log = logging.getLogger(__name__)
TZ = "Asia/Kolkata"
CACHE_VERSION = 4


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
        self.today = today or (date.fromisoformat(settings.demo_today) if settings.demo_today else pd.Timestamp.now(tz=TZ).date())
        self.lock = threading.RLock()
        self.cache = OrderedDict()
        path = Path(settings.db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.store = DemoStore(path)
        # Include source hashes so a deployment cannot reuse obsolete calculations.
        source = b"".join(Path(m.__file__).read_bytes() for m in (aggregate, annual, carbon, cycle, detectives, heats, mv, realdata, renewables, scheduler, store_module, tariff, twin, uncertainty))
        key = sha256((str(self.today) + json.dumps(asdict(cfg), sort_keys=True) + str(CACHE_VERSION)).encode() + source).hexdigest()
        cache_path = path.with_name(path.name + f".{key[:16]}.cache")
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
        self.__dict__.update(payload)
        # Durable ingest overlays survive same-day restarts without rerunning MC.
        ingested = self.warm and self.store.get_meta("ingest_key") == key
        logged = self.warm and self.store.get_meta("operator_log_key") == key
        if ingested:
            self.dataset.readings = self.store.read_readings(self.dataset.readings.index[0], self.dataset.readings.index[-1] + pd.Timedelta(minutes=1))
        if logged:
            self.dataset.heat_log = self.store.read_table("heat_log")
        if ingested or logged:
            self.refresh()
        self.key = key
        self.startup_ms = (perf_counter() - started) * 1000
        log.info("Demo startup %s today=%s %.1f ms", "warm" if self.warm else "cold", self.today, self.startup_ms)

    def _build(self):
        began = perf_counter()
        ds = twin.generate(self.cfg, end_date=self.today)
        matched = heats.match_heat_log(heats.detect_heats(ds.readings.furnace, self.cfg.plant.furnace_power_kw), ds.heat_log)
        daily = aggregate.daily_summary(ds.readings, matched, ds.phases, self.cfg)
        model = mv.fit_baseline(daily.loc[daily.phase == "baseline"])
        reporting = daily.loc[daily.phase == "reporting"]
        verified = mv.verify_savings(model, reporting, reporting.cost_rs / reporting.kwh)
        findings = detectives.run_detectives(ds.readings, matched, self.cfg, ds.readings.index[0], ds.readings.index[-1] + pd.Timedelta(minutes=1))
        uci = realdata.load_uci_steel(ROOT / "data/public/uci_steel_industry/Steel_industry_data.csv")
        ud = realdata.uci_daily(uci)
        # Omit Light_Load to avoid the 1440-minute sum collinearity with intercept.
        features = ["weekday"]
        for candidate in [c for c in ud if c.endswith("_minutes") and not c.startswith("Light")]:
            x = np.column_stack([np.ones(270), ud.iloc[:270][[*features, candidate]].to_numpy(float)])
            if np.linalg.matrix_rank(x) == x.shape[1]:
                features.append(candidate)
        um = mv.fit_baseline(ud.iloc[:270], features=features, try_extra=())
        uv = mv.verify_savings(um, ud.iloc[270:], self.cfg.tariff.energy_rs_per_kvah)
        uci_result = realdata.analyse_uci(uci, self.cfg)
        uci_result["mv"] = {**asdict(um), "verified": uv, "provenance": "measured", "note": "Chronological first 270 days fitted; remaining days evaluated. No intervention or causal savings claim."}
        report_start = pd.Timestamp(reporting.date.iloc[0], tz=TZ)
        load = ds.readings.loc[ds.readings.index >= report_start, "incomer_kw"].resample("15min").mean()
        missing_slots = int(load.isna().sum())
        load = load.fillna(load.groupby(load.index.hour * 60 + load.index.minute).transform("mean")).fillna(load.mean())
        solar = renewables.solar_sweep(load, self.cfg)
        solar["assumptions"].append(f"Representative modelled load: {missing_slots} missing 15-minute slots filled with reporting time-of-day means; meter/M&V data are not filled this way.")
        round1 = annual.round1_results(self.cfg)
        tn = annual.tn_results(self.cfg)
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
        payload = dict(dataset=ds, heats=matched, daily=daily, model=model, verified=verified,
            full_findings=findings, uci=uci_result, solar=solar, round1=round1, tn=tn, mc=mc, tornado=tor,
            detection=heats.score_detection(matched, ds.truth_heats),
            detective_scores=detectives.score_detectives(findings, ds.events),
            scheduler_validation=dict(milp_equals_dp=all(checks), cases_checked=len(checks), production_solve_ms=result.solve_ms,
                                      production_status=result.status, reference_feasible=result.reference_feasible,
                                      heat_cycle_minutes=inp.heat_slots * inp.slot_minutes, slot_minutes=inp.slot_minutes),
            open_access=renewables.open_access(tn["urjalens"]["annual_kwh"], self.cfg.plant.contract_demand_kva, self.cfg,
                                               coverage_share=renewables.daytime_share(load, self.cfg)),
            fuel_switch=renewables.fuel_switch(self.cfg.plant.production_days_per_year * self.cfg.plant.heats_per_day * self.cfg.plant.tonnes_per_heat, self.cfg),
            water=renewables.water_savings(max(0, 24 - (self.cfg.plant.shift_end_hour - self.cfg.plant.shift_start_hour) - self.cfg.urjalens.cooling_after_run_h), self.cfg))
        log.info("Engine build %.1f ms", (perf_counter() - began) * 1000)
        return payload

    def refresh(self):
        self.heats = heats.match_heat_log(heats.detect_heats(self.dataset.readings.furnace, self.cfg.plant.furnace_power_kw), self.dataset.heat_log)
        self.daily = aggregate.daily_summary(self.dataset.readings, self.heats, self.dataset.phases, self.cfg)
        self.model = mv.fit_baseline(self.daily.loc[self.daily.phase == "baseline"])
        self.cache.clear()

    def now(self, at=None):
        if at is None:
            return min(pd.Timestamp.now(tz=TZ).floor("min"), self.dataset.readings.index[-1])
        ts = pd.Timestamp(at)
        if pd.isna(ts) or ts.tzinfo is None:
            raise ValueError("at must be an ISO timestamp with a timezone offset")
        ts = ts.tz_convert(TZ).floor("min")
        if not self.dataset.readings.index[0] <= ts <= self.dataset.readings.index[-1]:
            raise ValueError("at must lie within the demo data range")
        return ts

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
