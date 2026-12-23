"""Synchronous BotData protocol and live implementation shared by both transports.

Every DemoBotData is bound to one demo session (the server-issued
``X-UrjaLens-Session`` for the simulator, ``"whatsapp"`` for real webhook
users). Action states, the bot's store memory, heat-log previews, plans made in
the session and plan approvals are scoped to that session. Plans are immutable,
keyed by ``plan_id``, and expire at their first planned start.
"""
from datetime import date, timedelta
from typing import Protocol
import pandas as pd
from urjalens import heats as heat_engine
from urjalens.store import Store, session_key
from . import services
from .jsonsafe import jsonsafe

DEFAULT_SESSION = services.DEFAULT_SESSION
TARGET_BASIS = "Annual-model practice ratio (1,357 / 1,510 kWh/t good) applied to the twin baseline; the owner sets the plant target in a pilot"
# Session meta key holding this session's preview heat-log entries.
OVERLAY_KEY = "heatlog.overlay"
OVERLAY_CAP = 64
PREVIEW_MESSAGE = "Demo preview, not written to the plant log."


class BotData(Protocol):
    def now(self) -> pd.Timestamp: ...
    def plant(self) -> dict: ...
    def daily_brief(self, day: date | None = None) -> dict: ...
    def actions(self, k: int = 3) -> list[dict]: ...
    def set_action_status(self, action_id: str, status: str, assignee: str | None = None) -> dict | None: ...
    def tomorrow_plan(self, plan_id: str | None = None) -> dict: ...
    def approve_plan(self, plan_id: str, approved_by: str | None = None) -> dict: ...
    def log_heat(self, heat_no: int, grade: str, tonnes: float) -> dict: ...
    def live_status(self) -> dict: ...
    def bill(self, month: str | None = None) -> dict: ...
    def store(self) -> Store: ...


class SessionStore:
    """The store as the bot sees it: meta keys are prefixed ``"{session}|"``."""

    def __init__(self, store, session):
        self._store, self._session = store, session

    def get_meta(self, key, default=None):
        return self._store.get_meta(session_key(self._session, key), default)

    def set_meta(self, key, value):
        return self._store.set_meta(session_key(self._session, key), value)

    def __getattr__(self, name):
        return getattr(self._store, name)


def classify_furnace(trace, cfg):
    """Furnace state of the latest minute from power bands and the heat phase.

    ``trace`` is the 1-minute furnace kW up to the latest visible minute. Bands
    (from the twin physics): melting at or above 80% of the lowest melt kW;
    holding in the hold band (up to 15% above its top) after a melt; tapping
    below 40 kW within 10 minutes of furnace activity that followed a melt; idle
    otherwise. Power between the hold band and melting is a melt pause (charging
    or sampling) when the furnace melted just before it, else the ramp of a new
    heat. Returns ``(state, phase, kw, ts)``; state is one of melting, holding,
    tapping, idle or unknown, and phase refines it (melting, melt_pause, ramping,
    holding, tapping, idle, standby, unknown).
    """
    valid = trace.dropna()
    if valid.empty or trace.index[-1] - valid.index[-1] > pd.Timedelta(minutes=3):
        return "unknown", "unknown", None, None
    ts, kw = valid.index[-1], float(valid.iloc[-1])
    melt_floor = 0.8 * cfg.twin.melt_kw_range[0]
    hold_top = 1.15 * cfg.twin.hold_kw_range[1]
    idle_max = 40.0
    recent = valid.loc[valid.index > ts - pd.Timedelta(minutes=60)]
    values = recent.to_numpy()
    if kw >= melt_floor:
        return "melting", "melting", kw, ts
    if kw > hold_top:
        # Walk back through the run above the hold band: a melt-level minute in it
        # makes this a pause inside the melt; reaching hold/idle first, a ramp.
        for value in values[-2::-1]:
            if value >= melt_floor:
                return "melting", "melt_pause", kw, ts
            if value <= hold_top:
                break
        return "melting", "ramping", kw, ts
    melted = recent.index[values >= melt_floor]
    if kw >= idle_max:
        if len(melted):
            after = recent.loc[recent.index > melted[-1]]
            low = (after < idle_max).astype(int)
            longest_low = int(low.groupby((low == 0).cumsum()).sum().max()) if len(low) else 0
            # A tap (4+ minutes near 0 kW) ends the heat; shorter dips happen in a hold.
            if longest_low < 4:
                return "holding", "holding", kw, ts
        return "idle", "standby", kw, ts
    active = recent.index[values >= idle_max]
    if len(active) and ts - active[-1] <= pd.Timedelta(minutes=10) and len(melted):
        return "tapping", "tapping", kw, ts
    return "idle", "idle", kw, ts


class DemoBotData:
    def __init__(self, state, now=None, session=DEFAULT_SESSION):
        self.state = state
        self.clock = now if now is not None else state.now()
        self.session = session

    def now(self):
        return self.clock

    @property
    def heat_log_mode(self):
        return "commit" if self.state.settings.heat_log_commits else "preview"

    def plant(self):
        return services.plant(self.state)

    def _brief_day(self, daily, day):
        """The last complete production day on or before ``day`` (before today)."""
        today = self.now().date()
        day = min(day or today - timedelta(days=1), today - timedelta(days=1))
        for back in range(8):
            candidate = daily.loc[daily.date == day - timedelta(days=back)]
            if len(candidate) and bool(candidate.iloc[0].production_day):
                return day - timedelta(days=back)
        return day

    def daily_brief(self, day=None):
        s, now = self.state, self.now()
        daily = services.daily_visible(s, now)
        # Monday's brief covers Saturday: a Sunday without melting has no kWh/t.
        day = self._brief_day(daily, day)
        row = daily.loc[daily.date == day]
        row = row.iloc[0].to_dict() if len(row) else {}
        actions = self.actions()
        # Waste on the brief's own day, once per root cause. Risks (a demand
        # spike) are possible future charges and questions (heats in peak hours)
        # are not confirmed, so neither counts as waste.
        by_root = {}
        for f in services.findings(s, now, "7d", self.session):
            if f["id"].endswith(f":{day}") and f.get("kind", "opportunity") not in ("risk", "question"):
                by_root[f["root_cause"]] = max(by_root.get(f["root_cause"], 0), f["params"].get("rs_per_occurrence", 0))
        # Same baseline as the Overview tile (complete, gated production days).
        baseline = services.baseline_site_sec(s, now)
        r1 = s.round1
        ratio = r1["urjalens"]["sec_site_kwh_per_t_good"] / r1["baseline"]["sec_site_kwh_per_t_good"]
        mv = services.mv_response(s, now)
        # Furnace kWh per tonne liquid on the brief day: matched heats with tonnes.
        h = services.visible_heats(s, now)
        h = h.loc[(h.start.dt.date == day) & h.tonnes.notna()]
        furnace_sec = float(h.kwh.sum() / h.tonnes.sum()) if len(h) and h.tonnes.sum() > 0 else None
        targets = {grade: float(v) for grade, v in s.cfg.heat_targets.practice_sec_kwh_per_t.items()}
        uncounted = mv.get("uncounted_days") or []
        missing_entry = next(
            (d for d in uncounted if d.get("missing_weight_count", 0) > 0 and d.get("can_count_with_weights")),
            None,
        )
        missing_weights = (
            dict(
                date=missing_entry["date"],
                short_date=missing_entry["short_date"],
                count=missing_entry["missing_weight_count"],
                can_count_with_weights=missing_entry["can_count_with_weights"],
                bot_supports_date=False,
                preview_only=not self.state.settings.heat_log_commits,
                missing_heats=missing_entry["missing_heats"],
                prompt=missing_entry["prompt"],
            )
            if missing_entry and missing_entry.get("missing_heats")
            else None
        )
        return jsonsafe(dict(date=str(day), day_label=services.day_label(day), heats=row.get("heats", 0), liquid_t=row.get("liquid_t", 0),
            sec_kwh_per_t_good=row.get("sec_kwh_per_t_good"), baseline_sec=baseline,
            target_sec=baseline * ratio if baseline is not None else None, target_basis=TARGET_BASIS,
            furnace_kwh_per_t_liquid=furnace_sec, furnace_targets_kwh_per_t=targets,
            furnace_targets_basis="Furnace practice target by grade (kWh/t liquid), config.HeatTargets",
            wasted_rs=sum(by_root.values()), verified_saving_rs_month=mv["verified_saving_rs_month"],
            verified_days=(mv.get("money") or {}).get("days"), mv_status=mv["status"],
            missing_weights=missing_weights,
            top_actions=actions, peak_share=row.get("peak_share"), pf=row.get("power_factor"), provenance="simulated"))

    def actions(self, k=3):
        return jsonsafe(services.ranked(self.state, self.now(), k, session=self.session))

    def set_action_status(self, action_id, status, assignee=None):
        return jsonsafe(services.set_action(self.state, self.now(), action_id, status, assignee, session=self.session))

    def tomorrow_plan(self, plan_id=None):
        """The default next-production-day plan, or exactly the stored plan ``plan_id``.

        A plan that is unknown to this session, stale (data changed), superseded or
        expired (its first start has passed on the dispatch clock) returns
        ``{status: "unknown_plan", plan_id, reason, message}``.
        """
        s, now = self.state, self.now()
        if plan_id is None:
            return jsonsafe(services.plan_summary(services.schedule(s, now)))
        return jsonsafe(services.get_plan(s, plan_id, self.session, now))

    def approve_plan(self, plan_id, approved_by=None):
        """Idempotent approval; ``approved`` is False with a ``reason`` for a plan
        that is unknown, stale, superseded or expired."""
        return jsonsafe(services.approve_plan(self.state, self.now(), plan_id, self.session, approved_by))

    # ------------------------------------------------------------ heat log

    def _overlay(self):
        entries = self.store().get_meta(OVERLAY_KEY, None)
        return entries if isinstance(entries, list) else []

    def _preview_heats(self, now):
        """Today's visible heats matched against the plant log plus this session's previews."""
        s = self.state
        today = now.date()
        detected = s.heats.loc[(s.heats.start >= now.normalize()) & (s.heats.end <= now)]
        logs = s.dataset.heat_log
        logs = logs.loc[(logs.date == today) & (logs.logged_at <= now)]
        overlay = [e for e in self._overlay() if e.get("date") == str(today)]
        if overlay:
            numbers = {services.heat_number(e["heat_no"]) for e in overlay}
            logs = logs.loc[~logs.heat_no.map(services.heat_number).isin(numbers)]
            extra = pd.DataFrame([dict(heat_no=e["heat_no"], date=today, grade=e["grade"], tonnes_tapped=float(e["tonnes_tapped"]),
                                       logged_at=pd.Timestamp(e["logged_at"]).tz_convert(s.heats.end.dt.tz)) for e in overlay])
            logs = pd.concat([logs, extra[[c for c in logs.columns if c in extra.columns]]], ignore_index=True)
        return heat_engine.match_heat_log(detected, logs)

    def log_heat(self, heat_no, grade, tonnes):
        """Log a heat's grade and tonnes; returns the receipt.

        Operator mode (HEAT_LOG_WRITES=1, not a public demo) writes the plant heat
        log. Otherwise the receipt is computed against this session's preview
        overlay; the shared dataset, heat log and store tables are never changed.
        """
        s, now = self.state, self.now()
        commit = s.settings.heat_log_commits
        flags = dict(saved_to_plant_log=False, preview=not commit)
        if heat_no < 1 or grade not in s.cfg.twin.grade_mix or not .5 <= tonnes <= 3:
            return dict(ok=False, heat_id=None, kwh=None, sec_kwh_per_t=None, hold_min=None, message="Use a positive heat number, FG260/SG500-7 and 0.5–3 tonnes.", **flags)
        with s.lock:
            if commit:
                h = services.visible_heats(s, now)
                h = h.loc[h.start >= now.normalize()]
            else:
                h = self._preview_heats(now)
            h = h.loc[h.heat_no.isna() | (h.heat_no.map(services.heat_number) == heat_no)]
            if h.empty:
                return dict(ok=False, heat_id=None, kwh=None, sec_kwh_per_t=None, hold_min=None, message="No completed unmatched heat (or same heat number) today.", **flags)
            row = h.sort_values("end").iloc[-1]
            new = dict(heat_no=f"{now:%Y%m%d}-{heat_no:02d}", date=now.date(), grade=grade, tonnes_tapped=tonnes, logged_at=row.end)
            receipt = dict(ok=True, heat_id=row.heat_id, kwh=row.kwh, sec_kwh_per_t=row.kwh / tonnes, hold_min=row.hold_min, provenance="simulated")
            if commit:
                logs = s.dataset.heat_log
                logs = logs.loc[~((logs.date == now.date()) & (logs.heat_no.map(services.heat_number) == heat_no))].copy()
                s.dataset.heat_log = pd.concat([logs, pd.DataFrame([new])], ignore_index=True)
                s.refresh()
                s.store.write_table("heat_log", s.dataset.heat_log)
                s.store.set_meta("operator_log_key", s.key)
                return jsonsafe(dict(receipt, message="Heat logged.", saved_to_plant_log=True, preview=False))
            entries = [e for e in self._overlay() if not (e.get("date") == str(now.date()) and services.heat_number(e.get("heat_no")) == heat_no)]
            entries.append(jsonsafe(new))
            self.store().set_meta(OVERLAY_KEY, entries[-OVERLAY_CAP:])
            return jsonsafe(dict(receipt, message=PREVIEW_MESSAGE, **flags))

    def live_status(self):
        s, now = self.state, self.now()
        r = services.readings(s, now, now - pd.Timedelta(minutes=60))
        if r.empty:
            return dict(ts=now.isoformat(), incomer_kw=None, furnace_kw=None, furnace_state="unknown", furnace_phase="unknown",
                        today_kwh=0, heats_today=0, provenance="simulated")
        state, phase, kw, ts = classify_furnace(r.furnace, s.cfg)
        last = r.iloc[-1]
        day = services.readings(s, now, now.normalize())
        return jsonsafe(dict(ts=(ts if ts is not None else r.index[-1]).isoformat(), incomer_kw=last.incomer_kw,
            furnace_kw=kw, furnace_state=state, furnace_phase=phase,
            state_basis="Furnace kW bands (melt, hold) and the last hour's heat phase",
            today_kwh=day.incomer_kw.sum() / 60,
            heats_today=int((services.visible_heats(s, now).start >= now.normalize()).sum()), provenance="simulated"))

    def bill(self, month=None):
        return jsonsafe(services.bill(self.state, self.now(), month))

    def store(self):
        return SessionStore(self.state.store, self.session)
