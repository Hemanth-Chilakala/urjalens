"""A realistic, entirely isolated BotData implementation for examples and tests."""
from copy import deepcopy
from datetime import timedelta
from types import SimpleNamespace

import pandas as pd


class FakeStore:
    def __init__(self):
        self.meta = {}

    def get_meta(self, key, default=None):
        return deepcopy(self.meta.get(key, default))

    def set_meta(self, key, value):
        self.meta[key] = deepcopy(value)


class FakeBotData:
    def __init__(self):
        self._store = FakeStore()
        self.settings = SimpleNamespace(public_url="")
        self.clock = pd.Timestamp("2026-11-03T20:00:00+05:30")
        self.daily_calls = []
        self.status_calls = []
        self.heat_calls = []
        self.heat_ok = True
        self.hold_min = 18
        self.languages = ["ta", "en", "hi", "kn", "te"]
        self.findings = []
        facts = [
            ("off_shift_idle", "compressor_night", "compressor", "Compressor on without production", 12345, {"kw": 40.0, "hours": 8.0, "kwh": 320.0, "rs_per_occurrence": 3200.0}, "maintenance"),
            ("furnace_holding", "furnace_holding", "furnace", "Furnace holding reached 32 min", 7000, {"kw": 160.0, "hours": .42, "max_hold_min": 32, "target_hold_min": 7, "alert_hold_min": 17.5}, "production"),
            ("power_factor", "apfc_stage", "incomer_kvar", "Power factor fell to 0.92", 6000, {"min_pf": .92, "pf_target": .99, "kvar_step": 180.0}, "electrical"),
        ]
        for detective, root, channel, title, saving, params, owner in facts:
            self.findings.append(dict(id=f"{detective}:{root}:2026-11-02", detective=detective, key=f"finding.{root}", channel=channel, title=title, body=title, severity="warning", params={**params, "rs_per_month": saving}, rs_per_month=saving, kwh_per_month=1000.0, confidence=.9, owner_role=owner, root_cause=root, status="open", assignee=None, provenance="simulated", evidence=[dict(start="2026-11-02T22:00:00+05:30", end="2026-11-03T06:00:00+05:30", channel=channel, kwh=320.0)]))
        self.plan = dict(day="2026-11-04", starts=[f"2026-11-04T{h:02}:00:00+05:30" for h in (6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17)], baseline_starts=[f"2026-11-04T{h:02}:00:00+05:30" for h in range(8, 19)], saving_rs_day=1620.0, heats_moved_out_of_peak=3, status="optimal", provenance="modelled")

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
        return dict(date=str(day), heats=12, liquid_t=17.4, sec_kwh_per_t_good=1357.0, baseline_sec=1510.0, target_sec=1350.0, wasted_rs=4270.0, verified_saving_rs_month=123456.0, top_actions=self.actions(), peak_share=.14, pf=.985, provenance="simulated")

    def tomorrow_plan(self):
        return deepcopy(self.plan)

    def log_heat(self, heat_no, grade, tonnes):
        self.heat_calls.append((heat_no, grade, tonnes))
        return dict(ok=self.heat_ok, heat_id="20261103-07", kwh=906.25, sec_kwh_per_t=906.25 / tonnes, hold_min=self.hold_min, message="Heat logged.", provenance="simulated")

    def live_status(self):
        return dict(ts=self.now().isoformat(), incomer_kw=1325.0, furnace_kw=1150.0, furnace_state="melting", today_kwh=14230.0, heats_today=10, provenance="simulated")
