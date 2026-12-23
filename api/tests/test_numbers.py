"""WP-N3: one money basis, capex split, carbon period identity, matched mould
supply, the cached sensitivity table and the validation report's session."""
import importlib.util
import json
from pathlib import Path
from urllib.parse import parse_qsl
import pytest

ROOT = Path(__file__).resolve().parents[2]


def ok(response):
    assert response.status_code == 200, response.text[:1000]
    value = response.json()
    json.dumps(value, allow_nan=False)
    return value


def session(client):
    data = ok(client.post("/api/demo/session"))
    return {data["header"]: data["token"]}, data["session_id"]


# ------------------------------------------------------------ money basis (R2-D6)

def test_money_basis_run_rate_drives_ladder_and_cash_flows(client):
    mv = ok(client.get("/api/mv"))
    money = mv["money"]
    days = money["days"]
    assert days == mv["verified"]["days"] == mv["reporting_period"]["days"] > 0
    assert money["measured_rs"] == pytest.approx(mv["verified"]["avoided_rs"])
    assert money["measured_kwh"] == pytest.approx(mv["verified"]["avoided_kwh"])
    assert money["measured_label"] == f"Rs {money['measured_rs']:,.0f} over {days} usable reporting days"
    run = money["measured_rs"] / days * 30
    assert money["run_rate_rs_30d"] == pytest.approx(run)
    assert money["unweighted_annual_rs_yr"] == pytest.approx(run * 365 / 30)
    # Finding 5: retained sample mix, production-only %, and calendar-weighted annualised figure.
    mix = money["sample_mix"]
    prod_only, idle_only, cal = money["production_only"], money["idle_only"], money["calendar_mix"]
    assert mix["retained_production_days"] + mix["retained_idle_days"] == days
    assert prod_only["days"] == mix["retained_production_days"]
    assert idle_only["days"] == mix["retained_idle_days"]
    assert prod_only["avoided_rs"] + idle_only["avoided_rs"] == pytest.approx(money["measured_rs"])
    assert prod_only["avoided_kwh"] + idle_only["avoided_kwh"] == pytest.approx(money["measured_kwh"])
    expected_cal_rs = (
        (prod_only["avoided_rs"] / prod_only["days"]) * cal["production_days_per_year"]
        + (idle_only["avoided_rs"] / idle_only["days"]) * cal["idle_days_per_year"]
    )
    assert money["annual_rs_yr"] == pytest.approx(expected_cal_rs)
    # Conservative sensitivity: the usable-day sum treated as a month.
    assert money["conservative_rs_month"] == pytest.approx(money["measured_rs"])
    assert money["conservative_rs_yr"] == pytest.approx(money["measured_rs"] * 365 / 30)
    assert money["conservative_change"] == pytest.approx(days / 30 - 1)
    # The ladder rung annualises with the calendar mix; the low end is the conservative case.
    impact = ok(client.get("/api/impact"))
    rung = next(r for r in impact["ladder"] if r["key"] == "twin_estimated")
    assert rung["value_rs_yr"] == pytest.approx(expected_cal_rs)
    assert rung["low_rs_yr"] == pytest.approx(money["conservative_rs_yr"]) and rung["high_rs_yr"] is None
    # Pro and Zero cash flows use the run-rate; the conservative case sits beside them.
    com = mv["commercials"]
    assert com == impact["commercials"]
    c = client.app.state.demo.cfg.commercials
    pro, zero = com["pro"]["run_rate"], com["zero"]["run_rate"]
    assert pro["saving_rs_month"] == pytest.approx(run) and zero["saving_rs_month"] == pytest.approx(run)
    assert pro["payback_months_all_in"] == pytest.approx(c.all_in_capex_rs / (run - c.saas_rs_per_month))
    assert pro["payback_months_savings_bundle"] == pytest.approx(c.savings_capex_rs / (run - c.saas_rs_per_month))
    assert zero["invoice_rs_month"] == pytest.approx(run * c.zero_capex_share_of_savings)
    assert com["pro"]["conservative"]["saving_rs_month"] == pytest.approx(money["measured_rs"])
    assert com["zero"]["conservative"]["saving_rs_month"] == pytest.approx(money["measured_rs"])
    assert mv["zero_capex"]["invoice_rs_month"] == pytest.approx(zero["invoice_rs_month"])
    assert "usable days only" in com["invoice_rule"]
    # The reconciliation uses the same per-30-day convention.
    rec = mv["reconciliation"]
    assert rec["verified_kwh_30d"] == pytest.approx(money["run_rate_kwh_30d"]) and rec["verified_rs_30d"] == pytest.approx(run)
    assert rec["modelled_kwh_30d"] == pytest.approx(rec["modelled_operational_kwh_30d"] + rec["modelled_scheduling_cooling_kwh_30d"])
    assert rec["modelled_scheduling_cooling_kwh_30d"] == pytest.approx(impact["bridge"]["annual_tod_measure_kwh"] * 30 / 365)


def test_no_rupee_band_anywhere(client):
    mv = ok(client.get("/api/mv"))
    money = mv["money"]
    assert money["rupee_band"] is None and "kWh only" in money["band_note"]
    band = money["kwh_band_90"]
    assert band["absolute_kwh"] == pytest.approx(mv["verified"]["absolute_uncertainty_kwh_90"])
    assert money["kwh_range_90"]["low"] == pytest.approx(money["measured_kwh"] - band["absolute_kwh"])
    assert money["kwh_range_90"]["high"] == pytest.approx(money["measured_kwh"] + band["absolute_kwh"])
    tile = next(k for k in ok(client.get("/api/overview"))["kpis"] if k["id"] == "savings_month")
    # Only the 90% confidence level may carry a percent sign: no relative band beside rupees.
    assert "\u00b1" not in tile["delta_label"] and "kWh" in tile["delta_label"] and "%" not in tile["delta_label"].replace("90% range", "")
    rung = next(r for r in ok(client.get("/api/impact"))["ladder"] if r["key"] == "twin_estimated")
    assert "No rupee band" in rung["basis"] and rung["high_rs_yr"] is None


# ------------------------------------------------------------ capex (R2-D7)

def test_zero_principal_is_kit_plus_savings_bundle(client):
    impact = ok(client.get("/api/impact"))
    capex, pay = impact["capex"], impact["paybacks"]
    assert capex["zero_financed_rs"] == 1_500_000
    assert capex["payback_basis"]["savings_bundle_plus_full_kit_rs"] == 1_500_000 and capex["payback_basis"]["all_in_rs"] == 3_200_000
    assert capex["kits"]["starter"]["installed_planning_rs"] == 300_000 and capex["kits"]["starter"]["installed_range_rs"] == [266_290, 372_490]
    assert capex["kits"]["full"]["installed_planning_rs"] == 700_000 and capex["kits"]["full"]["installed_range_rs"] == [621_803, 787_003]
    assert capex["kits"]["starter"]["mrp_rs"] == 160_090 and capex["kits"]["full"]["mrp_rs"] == 515_603
    assert all(x["label"] == "planning assumption, no quote" for x in capex["savings_bundle"] + capex["compliance_items"])
    assert pay["headline"] == "all_in_months" and pay["all_in_months"] > pay["savings_bundle_months"] > 0
    assert "payback_months_kit_only" not in impact["tn"]["summary"]
    mv = ok(client.get("/api/mv"))
    for block in (mv["zero_capex"], mv["commercials"]["zero"]["run_rate"], mv["commercials"]["zero"]["conservative"]):
        assert block["financed_capex_rs"] == 1_500_000
        assert block["recovery_months"] == pytest.approx(1_500_000 / block["invoice_rs_month"])
    lender = mv["commercials"]["lender_downside"]["run_rate"]
    assert lender["principal_rs"] == 1_500_000 and lender["downside"]["shortfall"] == pytest.approx(0.20)


# ------------------------------------------------------------ carbon pin (R2K13a, R2SOL17)

def test_carbon_page_pdf_and_share_link_use_one_period_and_revision(client):
    s = client.app.state.demo
    for product in ("sg_fitting", "grey_fitting"):
        page = ok(client.get("/api/carbon/passport", params={"product": product}))
        # Full closed days: the period ends at local midnight on or before the clock.
        assert page["period_end"].endswith("T00:00:00+05:30") and page["period_start"].endswith("T00:00:00+05:30")
        pdf = client.get("/api/carbon/passport.pdf", params={"product": product})
        assert pdf.status_code == 200
        assert pdf.headers["x-urjalens-period"] == f"{page['period_start']}/{page['period_end']}"
        assert pdf.headers["x-urjalens-passport-id"] == page["passport_id"] and page["passport_id"]
        assert pdf.headers["x-urjalens-revision"] == page["data_revision"] == s.revision
        share = page["share"]
        assert share["data_revision"] == s.revision and share["at"] == page["at"]
        # The test client's default ?at= would replace the link's query, so pass it explicitly.
        pdf_path, pdf_query = share["pdf_url"].split("?")
        json_path, json_query = share["json_url"].split("?")
        assert dict(parse_qsl(pdf_query)) == dict(period="last_30d", product=product, at=page["at"], data_revision=s.revision)
        linked = client.get(pdf_path, params=dict(parse_qsl(pdf_query)))
        assert linked.status_code == 200 and linked.headers["x-urjalens-passport-id"] == page["passport_id"]
        assert ok(client.get(json_path, params=dict(parse_qsl(json_query))))["passport_id"] == page["passport_id"]
        assert page["default_comparison"]["cn_code"] == page["cn_code"] and page["charge_mix"]["grade"] == page["grade"]
        assert page["pig_iron_lever"]["text"] and page["direct_inventory"] and "aux_kwh_unallocated" in page["coverage"]
    stale = client.get("/api/carbon/passport.pdf", params={"data_revision": "r000000000000000"})
    assert stale.status_code == 409
    # The Overview tile reads the same worksheet.
    tile = next(k for k in ok(client.get("/api/overview"))["kpis"] if k["id"] == "carbon")
    assert tile["value"] == pytest.approx(ok(client.get("/api/carbon/passport"))["total_t_co2_per_t"])


# ------------------------------------------------------------ scheduler (R2-D4)

def test_custom_solves_use_matched_mould_supply_and_report_infeasible(client):
    h, _ = session(client)
    default = ok(client.get("/api/schedule/tomorrow"))
    assert default["inputs"]["mould_supply"] == "fixed" and default["inputs"]["mould_sets_per_hour"] == pytest.approx(0.75)
    ten = ok(client.post("/api/schedule/optimise", json={"n_heats": 10}, headers=h))
    assert ten["inputs"]["mould_supply"] == "matched_to_heat_count"
    assert ten["inputs"]["mould_sets_per_hour"] == pytest.approx(10 / 16)
    assert "matched to the heat count" in ten["inputs"]["mould_basis"]
    assert ten["result"]["status"] == "optimal" and ten["infeasible"] is None and ten["explanation"]["napkin"]
    thirteen = ok(client.post("/api/schedule/optimise", json={"n_heats": 13}, headers=h))
    assert thirteen["result"]["status"] == "infeasible" and thirteen["result"]["cost_rs"] is None
    assert "exceeds" in thirteen["infeasible"]["reason"] and thirteen["annual_saving_rs"] is None


# ------------------------------------------------------------ sensitivity cache

def _fake_table(calls):
    def fake(cfg, day, **kwargs):
        calls.append(str(day))
        return {"day": str(day), "rows": [{"group": "default", "label": "Default", "value": None, "status": "optimal",
                                            "feasible": True, "saving_rs_day": 1.0}], "provenance": "modelled"}
    return fake


def _forget_sensitivity(s):
    s._sensitivity = None
    with s.store._lock, s.store._conn:
        s.store._conn.execute("DELETE FROM meta WHERE key LIKE 'engine.sensitivity|%'")


def test_sensitivity_is_computed_once_cached_and_lock_free(client, monkeypatch):
    from urjalens_api import demo as demo_module
    s = client.app.state.demo
    calls = []
    monkeypatch.setattr(demo_module.scheduler, "sensitivity", _fake_table(calls))
    _forget_sensitivity(s)
    try:
        # A read path that must not compute reports "pending".
        assert ok(client.get("/api/validation"))["sensitivity"]["status"] == "pending"
        # The route never takes the request lock.
        client.portal.call(client.app.state.request_lock.acquire)
        try:
            first = ok(client.get("/api/schedule/sensitivity"))
        finally:
            client.portal.call(client.app.state.request_lock.release)
        assert first["status"] == "ok" and first["cache"] == "computed" and first["day"] == str(s.plan_day)
        assert first["data_revision"] == s.revision
        again = ok(client.get("/api/schedule/sensitivity"))
        assert again["rows"] == first["rows"] and len(calls) == 1
        # Persisted: a fresh in-memory state reloads it from the store without solving.
        s._sensitivity = None
        assert ok(client.get("/api/schedule/sensitivity"))["cache"] == "stored" and len(calls) == 1
        assert ok(client.get("/api/validation"))["sensitivity"]["status"] == "ok"
    finally:
        _forget_sensitivity(s)


# ------------------------------------------------------------ validation report

class ClientApi:
    """validation_report's API interface over the TestClient, recording each call."""

    def __init__(self, client):
        self.client, self.headers, self.calls = client, {}, []

    def get(self, path, params=None):
        self.calls.append(("GET", path, dict(self.headers)))
        return ok(self.client.get("/api/" + path, params=params, headers=self.headers))

    def post(self, path, body=None):
        self.calls.append(("POST", path, dict(self.headers)))
        return ok(self.client.post("/api/" + path, json=body if body is not None else {}, headers=self.headers))


def test_validation_report_opens_a_session_before_mutations(client, monkeypatch):
    from urjalens_api import demo as demo_module
    spec = importlib.util.spec_from_file_location("validation_report", ROOT / "scripts" / "validation_report.py")
    report = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(report)
    s = client.app.state.demo
    monkeypatch.setattr(demo_module.scheduler, "sensitivity", _fake_table([]))
    _forget_sensitivity(s)
    api = ClientApi(client)
    try:
        text = report.build(api)
    finally:
        _forget_sensitivity(s)
    assert api.calls[0] == ("POST", "demo/session", {})
    header = report.SESSION_HEADER
    assert all(header in headers for _, _, headers in api.calls[1:])
    mutations = [path for method, path, _ in api.calls if method == "POST" and path != "demo/session"]
    assert {"schedule/optimise", "whatsapp/simulate"} <= set(mutations)
    money = ok(client.get("/api/mv"))["money"]
    assert "## Headline numbers" in text and f"{report.rs(money['measured_rs'])} over {money['days']} usable days" in text
    assert f"{report.rs(money['run_rate_rs_30d'])} per 30 days" in text and "Data revision" in text and "Git commit" in text
    assert report.indian(1234567.2) == "12,34,567" and report.indian(1087.499999999971) == "1,088"


def test_uncounted_days_phase_statistics_and_payback_scenarios(client):
    mv = ok(client.get("/api/mv"))
    ov = ok(client.get("/api/overview"))
    val = ok(client.get("/api/validation"))
    impact = ok(client.get("/api/impact"))
    # Uncounted days are listed newest first on both /api/mv and /api/overview.
    uncounted = mv["uncounted_days"]
    assert uncounted == ov["uncounted_days"]
    assert [u["date"] for u in uncounted] == sorted((u["date"] for u in uncounted), reverse=True)
    for u in uncounted:
        if u["missing_weight_count"] > 0:
            assert len(u["missing_heats"]) == u["missing_weight_count"]
            h0 = u["missing_heats"][0]
            assert {"date", "heat_id", "heat_no", "start", "start_time", "prompt_example"} <= h0.keys()
            if u["can_count_with_weights"]:
                assert not u["needs_reconciliation"]
                assert "real weight" in u["prompt"] and u["short_date"] in u["prompt"] and "This demo does not save entries" in u["prompt"]
                assert "1450" not in u["prompt"] and "day counts" not in u["prompt"]
                assert "1450" not in u["prompt"] and "and the day counts" not in u["prompt"]
            if u["needs_reconciliation"]:
                assert "pour log" in u["prompt"] and "day count" not in u["prompt"] and "day counts" not in u["prompt"]
    # Add the explicit 9 Nov split-heat and peak-question checks in test_platform.py (2026-11-28 clock).

    # Phase statistics match the exact eligible M&V day sets and separate calendar vs production days.
    ps = mv["phase_statistics"]
    assert ps == val["twin_phase_statistics"]
    assert ps["phases"]["baseline"]["eligible_days"] == mv["baseline_period"]["days"]
    assert ps["phases"]["reporting"]["eligible_days"] == mv["reporting_period"]["days"]
    for p in ps["phases"].values():
        assert p["calendar_days"] == p["eligible_days"] + p["excluded_days"]
        assert p["eligible_days"] == p["eligible_production_days"] + p["idle_days"]

    # SEC primary tile is whole reporting period vs baseline; last 7 days is secondary.
    sec_tile = next(k for k in ov["kpis"] if k["id"] == "sec")
    cmp = ov["sec_comparison"]
    assert sec_tile["value"] == pytest.approx(cmp["primary"]["value"])
    assert sec_tile["secondary_value"] == pytest.approx(cmp["last_7d"]["value"])
    assert cmp["primary"]["days"] == ps["phases"]["reporting"]["eligible_production_days"]
    assert cmp["primary"]["baseline_days"] == ps["phases"]["baseline"]["eligible_production_days"]

    # Payback scenarios, largest measure, per-measure basis, and Rs 32 L wording on /api/impact.
    pbs = impact["payback_scenarios"]
    cases = {c["key"]: c for c in pbs["cases"]}
    assert cases["full_adoption"]["payback_months_all_in"] == pytest.approx(11.639883, rel=1e-4)
    assert cases["half_gross_saving"]["payback_months_all_in"] == pytest.approx(23.799178, rel=1e-4)
    assert pbs["inputs"]["furnace_sec_baseline_kwh_per_t_liquid"] == 614.3
    assert pbs["inputs"]["furnace_sec_after_kwh_per_t_liquid"] == 603.5
    assert impact["largest_measure"]["key"] == "cooling_interlock"
    assert all(m.get("basis") for m in impact["measures"])
    assert "meters, repairs and compliance equipment together" in impact["commercials"]["pro"]["basis"]
    assert impact["furnace_physics"]["hold_kw_mean"] == 100.0

    # Overview cache key hashes all modules that shape the overview payload.
    from urjalens_api import demo as demo_module
    assert demo_module.OVERVIEW_CACHE_VERSION >= 2
    assert len(demo_module._overview_source_hash()) == 16
