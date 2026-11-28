"""Synchronous BotData protocol and live implementation shared by both transports.

Every DemoBotData is bound to one demo session (``X-Demo-Session`` for the
simulator, ``"whatsapp"`` for real webhook users). Action states and the bot's
store memory are scoped to that session; plans are global and immutable, keyed
by ``plan_id``.
"""
from datetime import date, timedelta
from typing import Protocol
import pandas as pd
from urjalens.store import Store, session_key
from . import services
from .jsonsafe import jsonsafe

DEFAULT_SESSION = services.DEFAULT_SESSION
TARGET_BASIS = "Round-1 furnace-practice target applied to the twin baseline"


class BotData(Protocol):
    def now(self) -> pd.Timestamp: ...
    def plant(self) -> dict: ...
    def daily_brief(self, day: date | None = None) -> dict: ...
    def actions(self, k: int = 3) -> list[dict]: ...
    def set_action_status(self, action_id: str, status: str, assignee: str | None = None) -> dict | None: ...
    def tomorrow_plan(self, plan_id: str | None = None) -> dict: ...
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


class DemoBotData:
    def __init__(self, state, now=None, session=DEFAULT_SESSION):
        self.state = state
        self.clock = now if now is not None else state.now()
        self.session = session

    def now(self):
        return self.clock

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
        # spike) are possible future charges, not energy wasted, so excluded.
        by_root = {}
        for f in services.findings(s, now, "7d", self.session):
            if f["id"].endswith(f":{day}") and f.get("kind", "opportunity") != "risk":
                by_root[f["root_cause"]] = max(by_root.get(f["root_cause"], 0), f["params"].get("rs_per_occurrence", 0))
        base = daily.loc[(daily.phase == "baseline") & daily.production_day]
        baseline = float(base.kwh.sum() / base.good_t.sum()) if len(base) and base.good_t.sum() else None
        r1 = s.round1
        ratio = r1["urjalens"]["sec_site_kwh_per_t_good"] / r1["baseline"]["sec_site_kwh_per_t_good"]
        mv = services.mv_response(s, now)
        return jsonsafe(dict(date=str(day), day_label=services.day_label(day), heats=row.get("heats", 0), liquid_t=row.get("liquid_t", 0),
            sec_kwh_per_t_good=row.get("sec_kwh_per_t_good"), baseline_sec=baseline,
            target_sec=baseline * ratio if baseline is not None else None, target_basis=TARGET_BASIS,
            wasted_rs=sum(by_root.values()), verified_saving_rs_month=mv["verified_saving_rs_month"], mv_status=mv["status"],
            top_actions=actions, peak_share=row.get("peak_share"), pf=row.get("power_factor"), provenance="simulated"))

    def actions(self, k=3):
        return jsonsafe(services.ranked(self.state, self.now(), k, session=self.session))

    def set_action_status(self, action_id, status, assignee=None):
        return jsonsafe(services.set_action(self.state, self.now(), action_id, status, assignee, session=self.session))

    def tomorrow_plan(self, plan_id=None):
        s, now = self.state, self.now()
        if plan_id is None:
            plan = services.plan_summary(services.schedule(s, now))
        else:
            plan = services.get_plan(s, plan_id)
            # Unknown ids and plans for a day already past are not approvable.
            if plan is None or plan.get("day", "") < str(now.date()):
                return dict(status="unknown_plan", plan_id=plan_id, provenance="modelled")
        return jsonsafe(plan)

    def log_heat(self, heat_no, grade, tonnes):
        s, now = self.state, self.now()
        if heat_no < 1 or grade not in s.cfg.twin.grade_mix or not .5 <= tonnes <= 3:
            return dict(ok=False, heat_id=None, kwh=None, sec_kwh_per_t=None, hold_min=None, message="Use a positive heat number, FG260/SG500-7 and 0.5–3 tonnes.")
        with s.lock:
            h = services.visible_heats(s, now)
            h = h.loc[(h.start >= now.normalize()) & (h.heat_no.isna() | (h.heat_no.map(services.heat_number) == heat_no))]
            if h.empty:
                return dict(ok=False, heat_id=None, kwh=None, sec_kwh_per_t=None, hold_min=None, message="No completed unmatched heat (or same heat number) today.")
            row = h.sort_values("end").iloc[-1]
            logs = s.dataset.heat_log
            logs = logs.loc[~((logs.date == now.date()) & (logs.heat_no.map(services.heat_number) == heat_no))].copy()
            new = dict(heat_no=f"{now:%Y%m%d}-{heat_no:02d}", date=now.date(), grade=grade, tonnes_tapped=tonnes, logged_at=row.end)
            s.dataset.heat_log = pd.concat([logs, pd.DataFrame([new])], ignore_index=True)
            s.refresh()
            s.store.write_table("heat_log", s.dataset.heat_log)
            s.store.set_meta("operator_log_key", s.key)
            return jsonsafe(dict(ok=True, heat_id=row.heat_id, kwh=row.kwh, sec_kwh_per_t=row.kwh / tonnes, hold_min=row.hold_min, message="Heat logged.", provenance="simulated"))

    def live_status(self):
        s, now = self.state, self.now()
        r = services.readings(s, now)
        if r.empty:
            return dict(ts=now.isoformat(), incomer_kw=None, furnace_kw=None, furnace_state="off", today_kwh=0, heats_today=0, provenance="simulated")
        last = r.iloc[-1]
        rated = s.cfg.plant.furnace_power_kw
        furnace = last.furnace
        state = "off" if pd.isna(furnace) else "melting" if furnace > rated * .35 else "holding" if furnace >= 40 else "off"
        return jsonsafe(dict(ts=r.index[-1].isoformat(), incomer_kw=last.incomer_kw, furnace_kw=furnace, furnace_state=state,
            today_kwh=r.loc[r.index >= now.normalize(), "incomer_kw"].sum() / 60,
            heats_today=int((services.visible_heats(s, now).start >= now.normalize()).sum()), provenance="simulated"))

    def bill(self, month=None):
        return jsonsafe(services.bill(self.state, self.now(), month))

    def store(self):
        return SessionStore(self.state.store, self.session)
