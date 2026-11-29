"""A realistic, entirely isolated BotData implementation for examples and tests.

Follows the BotData contract in reviews/CONSOLIDATED.md: plans by immutable
plan_id (unknown ids return {status: "unknown_plan"}), a month-to-date bill(),
and a `kind` on every action.
"""
from copy import deepcopy
from datetime import timedelta
import hashlib
import json
from types import SimpleNamespace

import pandas as pd


class FakeStore:
    def __init__(self):
        self.meta = {}

    def get_meta(self, key, default=None):
        return deepcopy(self.meta.get(key, default))

    def set_meta(self, key, value):
        self.meta[key] = deepcopy(value)


def _starts(day, times):
    return [f"{day}T{t}:00+05:30" for t in times]


class FakeBotData:
    def __init__(self, risk_first=False):
        self._store = FakeStore()
        self.settings = SimpleNamespace(public_url="")
        self.clock = pd.Timestamp("2026-11-03T20:00:00+05:30")  # a Tuesday
        self.daily_calls = []
        self.status_calls = []
        self.heat_calls = []
        self.plan_calls = []
        self.heat_ok = True
        self.heat_saved = True  # P3: saved_to_plant_log; False = demo preview
        self.hold_min = 18
        # Opt-in hooks (R2K15 contract): phone -> opt-in timestamp.
        self.opt_ins = {}
        self.consent_calls = []
        self.languages = ["ta", "en", "hi", "kn", "te"]
        self.findings = []
        facts = [
            ("off_shift_idle", "compressor_night", "compressor", "Compressor on without production", 12345, {"kw": 40.0, "hours": 8.0, "kwh": 320.0, "rs_per_occurrence": 3200.0}, "maintenance", "opportunity"),
            ("furnace_holding", "furnace_holding", "furnace", "Furnace holding reached 32 min", 7000, {"kw": 160.0, "hours": .42, "max_hold_min": 32, "target_hold_min": 7, "alert_hold_min": 17.5}, "production", "opportunity"),
            ("power_factor", "apfc_stage", "incomer_kvar", "Power factor fell to 0.92", 6000, {"min_pf": .92, "pf_target": .99, "kvar_step": 180.0}, "electrical", "opportunity"),
            ("max_demand", "coincident_starts", "incomer_kw", "15-min demand reached 1,821 kVA", 67000, {"max_kva": 1821.3, "avoidable_kva": 110.2, "rs_per_occurrence": 67000.0}, "electrical", "risk"),
        ]
        for detective, root, channel, title, saving, params, owner, kind in facts:
            self.findings.append(dict(id=f"{detective}:{root}:2026-11-02", detective=detective, key=f"finding.{root}", kind=kind, channel=channel, title=title, body=title, severity="warning", params={**params, "rs_per_month": saving}, rs_per_month=saving, kwh_per_month=0.0 if kind == "risk" else 1000.0, confidence=.9, owner_role=owner, root_cause=root, status="open", assignee=None, occurrences=1, first_seen="2026-11-02", last_seen="2026-11-02", group_ids=[f"{detective}:{root}:2026-11-02"], provenance="simulated", evidence=[dict(start="2026-11-02T22:00:00+05:30", end="2026-11-03T06:00:00+05:30", channel=channel, kwh=320.0)]))
        if risk_first:
            self.findings.insert(0, self.findings.pop())
        self.plan = dict(day="2026-11-04", rolled_from=None, starts=_starts("2026-11-04", ("06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "13:00", "14:00", "15:00", "16:00", "17:00")), baseline_starts=_starts("2026-11-04", [f"{h:02}:00" for h in range(8, 19)]), saving_rs_day=1620.0, heats_moved_out_of_peak=3, status="optimal", n_heats=11, custom=False, mould_ready=dict(initial_heats=4, per_hour=.75), provenance="modelled")
        # Server-side store of immutable plans, keyed by plan_id.
        self.plans = {}
        # kwh_by_band and electricity_tax_included follow the R2 P3 contract.
        self.month_bill = dict(month="2026-11", days=3, kwh=41230.0, kvah=43400.0, md_kva=1652.0, billable_kva=1710.0, floor_kva=1710.0, pf=.95, energy_rs=309225.0, demand_rs=1039680.0, pf_penalty_rs=0.0, total_rs=1348905.0, tariff_name="TN HT-I A (FY2025-26)", kwh_by_band=dict(peak=9100.0, normal=22630.0, night=9500.0), electricity_tax_included=False, provenance="simulated")

    # Scenario helpers -----------------------------------------------------
    def saturday(self):
        """Saturday evening: the next production day is Monday (Sunday closed)."""
        self.clock = pd.Timestamp("2026-11-28T17:49:00+05:30")
        times = ("06:00", "07:10", "08:20", "09:30", "10:40", "11:50", "13:00", "14:10", "15:20", "16:30", "17:40", "18:50")
        self.plan.update(day="2026-11-30", rolled_from="2026-11-29", starts=_starts("2026-11-30", times), baseline_starts=_starts("2026-11-30", [f"{h:02}:00" for h in range(6, 18)]), saving_rs_day=7024.0, heats_moved_out_of_peak=4, n_heats=12)
        self.month_bill.update(days=28, kwh=398400.0, kvah=419400.0, md_kva=1821.3, billable_kva=1821.3, energy_rs=2988000.0, demand_rs=1107350.0, total_rs=4095350.0, kwh_by_band=dict(peak=88000.0, normal=220400.0, night=90000.0))
        return self

    def opt_in(self, *phones):
        """Phones that opted in before this conversation (e.g. a signed line)."""
        for phone in phones:
            self.opt_ins[phone] = "2026-11-01T09:00:00+05:30"
        return self

    def optimise(self, **changes):
        """Simulate a Scheduler solve with custom inputs; return its plan_id."""
        return self._register({**self.plan, **changes, "custom": True})["plan_id"]

    def _register(self, plan):
        plan = {k: v for k, v in plan.items() if k != "plan_id"}
        identity = json.dumps({k: plan.get(k) for k in ("day", "starts", "n_heats", "custom", "saving_rs_day")}, sort_keys=True)
        plan["plan_id"] = "p" + hashlib.sha256(identity.encode()).hexdigest()[:15]
        self.plans.setdefault(plan["plan_id"], deepcopy(plan))
        return plan

    def expire_plans(self):
        self.plans.clear()

    # BotData ---------------------------------------------------------------
    def now(self):
        return self.clock

    def plant(self):
        return dict(name="Sri Murugan Castings", city="Coimbatore", languages=self.languages)

    def store(self):
        return self._store

    def actions(self, k=3):
        return deepcopy([f for f in self.findings if f["status"] in ("open", "assigned")][:k])

    def set_action_status(self, action_id, status, assignee=None):
        self.status_calls.append((action_id, status, assignee))
        for finding in self.findings:
            if finding["id"] == action_id:
                finding["status"] = status
                if assignee is not None:
                    finding["assignee"] = assignee
                return deepcopy(finding)
        return None

    def daily_brief(self, day=None):
        day = day or self.now().date() - timedelta(days=1)
        self.daily_calls.append(day)
        # Like the adapter: a Sunday has no melting, so report the last production day.
        while day.weekday() == 6:
            day -= timedelta(days=1)
        # furnace_targets_kwh_per_t: P3 contract. furnace_kwh_per_t_liquid: the
        # data-layer field B3 asks for (see reviews/wp_reports/B3.md).
        return dict(date=str(day), heats=12, liquid_t=17.4, sec_kwh_per_t_good=1367.0, baseline_sec=1510.0, target_sec=1357.0, target_basis="Round-1 furnace-practice target applied to the twin baseline", wasted_rs=4270.0, verified_saving_rs_month=123456.0, verified_days=26, top_actions=self.actions(), peak_share=.14, pf=.985, furnace_kwh_per_t_liquid=612.2, furnace_targets_kwh_per_t={"FG260": 600.0, "SG500-7": 625.0}, provenance="simulated")

    def tomorrow_plan(self, plan_id=None):
        self.plan_calls.append(plan_id)
        if plan_id is None:
            return deepcopy(self._register(self.plan))
        stored = self.plans.get(plan_id)
        return deepcopy(stored) if stored else {"status": "unknown_plan"}

    def bill(self, month=None):
        return deepcopy(self.month_bill)

    def log_heat(self, heat_no, grade, tonnes):
        self.heat_calls.append((heat_no, grade, tonnes))
        return dict(ok=self.heat_ok, heat_id="20261103-07", kwh=906.25, sec_kwh_per_t=906.25 / tonnes, hold_min=self.hold_min, message="Heat logged.", saved_to_plant_log=self.heat_saved, preview=not self.heat_saved, provenance="simulated")

    def live_status(self):
        return dict(ts=self.now().isoformat(), incomer_kw=1325.0, furnace_kw=1150.0, furnace_state="melting", today_kwh=14230.0, heats_today=10, provenance="simulated")

    def record_opt_in(self, phone, ts):
        self.consent_calls.append(("in", phone, ts))
        self.opt_ins[phone] = ts

    def record_opt_out(self, phone, ts):
        self.consent_calls.append(("out", phone, ts))
        self.opt_ins.pop(phone, None)

    def opted_in(self, phone):
        return phone in self.opt_ins
