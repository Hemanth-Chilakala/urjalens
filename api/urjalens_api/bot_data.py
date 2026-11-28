"""Synchronous BotData protocol and live implementation shared by both transports."""
from datetime import date, timedelta
from typing import Protocol
import pandas as pd
from urjalens.store import Store
from . import services
from .jsonsafe import jsonsafe


class BotData(Protocol):
    def now(self) -> pd.Timestamp: ...
    def plant(self) -> dict: ...
    def daily_brief(self, day: date | None = None) -> dict: ...
    def actions(self, k: int = 3) -> list[dict]: ...
    def set_action_status(self, action_id: str, status: str, assignee: str | None = None) -> dict | None: ...
    def tomorrow_plan(self) -> dict: ...
    def log_heat(self, heat_no: int, grade: str, tonnes: float) -> dict: ...
    def live_status(self) -> dict: ...
    def store(self) -> Store: ...


class DemoBotData:
    def __init__(self, state, now=None):
        self.state = state
        self.clock = now if now is not None else state.now()

    def now(self):
        return self.clock

    def plant(self):
        return services.plant(self.state)

    def daily_brief(self, day=None):
        s, now = self.state, self.now()
        day = day or now.date()
        daily = services.daily_visible(s, now)
        # Monday's brief covers Saturday: a Sunday without melting has no kWh/t.
        for back in range(7):
            candidate = daily.loc[daily.date == day - timedelta(days=back)]
            if len(candidate) and bool(candidate.iloc[0].production_day):
                day = day - timedelta(days=back)
                break
        row = daily.loc[daily.date == day]
        row = row.iloc[0].to_dict() if len(row) else {}
        actions = self.actions()
        # Waste on the brief's own day. A demand-charge finding prices a monthly
        # charge risk, not energy wasted that day, so it is not added here.
        # Two detectives can price the same energy (cooling idle and cooling
        # after-run share a root cause), so count each root cause once.
        by_root = {}
        for f in services.findings(s, now, "7d"):
            if f["id"].endswith(f":{day}") and f["detective"] != "max_demand":
                by_root[f["root_cause"]] = max(by_root.get(f["root_cause"], 0), f["params"].get("rs_per_occurrence", 0))
        baseline = daily.loc[(daily.phase == "baseline") & daily.production_day].sec_kwh_per_t_good.mean()
        return jsonsafe(dict(date=str(day), heats=row.get("heats", 0), liquid_t=row.get("liquid_t", 0), sec_kwh_per_t_good=row.get("sec_kwh_per_t_good"), baseline_sec=baseline,
            target_sec=s.round1["urjalens"]["sec_site_kwh_per_t_good"],
            wasted_rs=sum(by_root.values()), verified_saving_rs_month=services.mv_response(s, now)["verified_saving_rs_month"], top_actions=actions, peak_share=row.get("peak_share"), pf=row.get("power_factor"), provenance="simulated"))

    def actions(self, k=3):
        return jsonsafe(services.ranked(self.state, self.now(), k))

    def set_action_status(self, action_id, status, assignee=None):
        return jsonsafe(services.set_action(self.state, self.now(), action_id, status, assignee))

    def tomorrow_plan(self):
        plan = services.schedule(self.state, self.now())
        return jsonsafe(dict(day=plan["day"], starts=plan["result"]["starts"], baseline_starts=plan["result"]["baseline_starts"], saving_rs_day=plan["result"]["saving_rs"], heats_moved_out_of_peak=plan["result"]["heats_moved_out_of_peak"], status=plan["result"]["status"], provenance="modelled"))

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
        return jsonsafe(dict(ts=r.index[-1].isoformat(), incomer_kw=last.incomer_kw, furnace_kw=last.furnace,
            furnace_state="melting" if last.furnace > s.cfg.plant.furnace_power_kw * .5 else "holding" if last.furnace >= 40 else "off",
            today_kwh=r.loc[r.index >= now.normalize(), "incomer_kw"].sum() / 60,
            heats_today=int((services.visible_heats(s, now).start >= now.normalize()).sum()), provenance="simulated"))

    def store(self):
        return self.state.store
