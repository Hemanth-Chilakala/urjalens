"""Event recall, clean-day specificity, pricing and actionable evidence."""

from dataclasses import replace
from time import perf_counter

import numpy as np
import pandas as pd
import pytest

from urjalens.config import CHANNELS
from urjalens.detectives import machine_health, rank_actions, run_detectives, score_detectives, score_machine_health, rupees
from urjalens.model import Evidence, Finding
from urjalens.heats import detect_heats
from urjalens.tariff import rate_rs_per_kvah


@pytest.fixture(scope="module")
def findings(twin, detected):
    return run_detectives(twin.readings, detected, twin.cfg, twin.readings.index[0], twin.readings.index[-1] + pd.Timedelta(minutes=1))


@pytest.mark.parametrize("kind", ["sunday_compressor", "air_leaks", "long_holding", "peak_melting",
    "apfc_failure", "compressor_slippage", "office_anomaly", "cooling_overnight", "demand_spike"])
def test_each_event_type(twin, findings, kind):
    scores = score_detectives(findings, twin.events)
    assert scores[kind]["total"] > 0
    assert scores[kind]["rate"] >= 0.9
    assert scores["overall"]["rate"] >= 0.9


def test_all_eight_rules_and_stable_findings(twin, detected, findings):
    assert {f.detective for f in findings} == {"off_shift_idle", "compressor_leak", "cooling_after_run",
        "furnace_holding", "peak_melting", "power_factor", "max_demand", "anomaly"}
    assert len({f.id for f in findings}) == len(findings)
    for f in findings:
        assert f.provenance == "simulated" and f.key.startswith("finding.")
        assert f.owner_role in ("maintenance", "production", "electrical", "management")
        assert f.rs_per_month > 0 and 0 < f.confidence <= 1
        assert f.params and f.evidence
        assert len(f.title) <= 60 and len(f.body) <= 140
        assert f.id == f"{f.detective}:{f.root_cause}:{pd.Timestamp(f.evidence[0].start).date()}"
        assert all(pd.Timestamp(e.start) < pd.Timestamp(e.end) for e in f.evidence)
        expected = "critical" if f.rs_per_month >= 20000 else ("warning" if f.rs_per_month >= 3000 else "info")
        assert f.severity == expected
    day = twin.readings.index[-1].normalize()
    a = run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    b = run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    assert [f.to_dict() for f in a] == [f.to_dict() for f in b]


def test_finding_bodies_name_the_cost_period(findings):
    for finding in findings:
        if finding.detective == "max_demand":
            assert "per month avoidable" in finding.body
        else:
            assert f"{rupees(finding.params['rs_per_occurrence'])} today" in finding.body
    pf = next(f for f in findings if f.detective == "power_factor")
    assert "avoidable" not in pf.body


def test_incomplete_demand_block_is_not_a_demand_finding(twin, detected):
    frame = twin.readings.iloc[:10]
    result = run_detectives(frame, detected.iloc[:0], twin.cfg, frame.index[0], frame.index[-1] + pd.Timedelta(minutes=1))
    assert not any(f.detective == "max_demand" for f in result)


def test_clean_reporting_days_have_no_critical_false_alarm(twin, findings):
    clean = 0
    for value in twin.phases.loc[twin.phases.phase == "reporting", "date"]:
        day = pd.Timestamp(value, tz=twin.cfg.plant.timezone)
        overlap = twin.events[(twin.events.start < day + pd.Timedelta(days=1)) & (twin.events.end > day)]
        if not overlap.empty:
            continue
        clean += 1
        result = [f for f in findings if pd.Timestamp(f.evidence[0].start).date() == value]
        assert not any(f.severity == "critical" for f in result)
    assert clean >= 5


def test_pricing_uses_observed_tod_and_pf(twin, findings):
    finding = next(f for f in findings if f.detective == "off_shift_idle" and f.root_cause == "compressor_night")
    cost = 0
    for evidence in finding.evidence:
        r = twin.readings.loc[(twin.readings.index >= evidence.start) & (twin.readings.index < evidence.end)]
        pf = r.incomer_kw / np.hypot(r.incomer_kw, r.incomer_kvar)
        cost += (r.compressor / pf * rate_rs_per_kvah(r.index, twin.cfg.tariff)).sum() / 60
    assert finding.params["rs_per_occurrence"] == pytest.approx(cost, rel=.005)
    assert finding.rs_per_month == pytest.approx(finding.params["mean_rs_per_occurrence"] * max(1, finding.params["occurrences_28d"]) * 30/28)
    assert "trailing 28 days" in finding.params["basis"]


def test_rank_and_last_three_days(twin, findings):
    start = twin.readings.index[-1].normalize() - pd.Timedelta(days=2)
    recent = [f for f in findings if pd.Timestamp(f.evidence[0].start) >= start]
    ranked = rank_actions(recent)
    assert len(ranked) == 3 and len({f.root_cause for f in ranked}) == 3
    assert [f.rs_per_month * f.confidence for f in ranked] == sorted(
        [f.rs_per_month * f.confidence for f in ranked], reverse=True)
    duplicate = replace(ranked[0], id="duplicate", rs_per_month=0.01)
    assert rank_actions([duplicate, ranked[0]]) == [ranked[0]]
    assert rank_actions(recent, 0) == []


def test_event_scoring_requires_channel_and_expected_rule(twin):
    event = twin.events.iloc[0]
    wrong = Finding("x", "anomaly", "info", "x", "x", "finding.x", evidence=[
        Evidence(event.start.isoformat(), event.end.isoformat(), event.channel)])
    assert score_detectives([wrong], twin.events.iloc[:1])[event.type]["detected"] == 0


def test_anomaly_profile_detects_an_unseen_auxiliary_fault(twin, detected):
    day = pd.Timestamp("2026-10-19", tz=twin.cfg.plant.timezone)
    r = twin.readings.copy()
    mask = (r.index >= day + pd.Timedelta(hours=2)) & (r.index < day + pd.Timedelta(hours=3))
    r.loc[mask, "fettling"] += 50
    result = run_detectives(r, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    assert any(f.detective == "anomaly" and f.channel == "fettling" for f in result)


def test_health_and_performance(twin, detected):
    day = twin.readings.index[-1].normalize()
    start = perf_counter()
    run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    assert perf_counter() - start < 1.5
    result = machine_health(twin.readings, twin.cfg, day, day + pd.Timedelta(days=1))
    assert [item["channel"] for item in result] == list(CHANNELS) + ["incomer"]
    assert all(len(item["note"]) <= 70 and "metric" in item for item in result)
    for channel in ("dust_collector", "compressor"):
        assert next(h for h in result if h["channel"] == channel)["status"] == "warning"
    scores = score_machine_health({day: result}, twin.events)
    assert all(v["rate"] >= .9 for v in scores.values())
    assert all(item["status"] in ("ok", "warning", "critical") for item in result)


def test_empty_window_and_naive_bounds(twin, detected):
    end = twin.readings.index[-1] + pd.Timedelta(days=1)
    assert run_detectives(twin.readings, detected, twin.cfg, end, end + pd.Timedelta(days=1)) == []
    with pytest.raises(ValueError):
        run_detectives(twin.readings, detected, twin.cfg, pd.Timestamp("2026-11-02"), end)


def test_reference_is_strictly_historical(twin, detected):
    day = twin.readings.index[-1].normalize()
    reference = twin.readings[(twin.readings.index >= day - pd.Timedelta(days=28)) & (twin.readings.index < day)]
    implicit = run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    explicit = run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1), reference=reference)
    assert [f.to_dict() for f in implicit] == [f.to_dict() for f in explicit]


def test_billing_opportunities_do_not_claim_physical_energy_savings(findings):
    for finding in findings:
        if finding.detective in ("power_factor", "peak_melting", "max_demand"):
            assert finding.kwh_per_month == 0


def test_charging_dips_before_final_hold_are_not_priced_as_waste(twin):
    frame = twin.readings.iloc[:1440].copy() * 0
    frame.loc[frame.index[400:410], "furnace"] = 1150
    frame.loc[frame.index[410:430], "furnace"] = 180
    frame.loc[frame.index[430:440], "furnace"] = 1150
    frame.loc[frame.index[440:448], "furnace"] = 180
    frame["incomer_kw"] = frame.furnace
    heats = detect_heats(frame.furnace, twin.cfg.plant.furnace_power_kw)
    findings = run_detectives(frame, heats, twin.cfg, frame.index[0], frame.index[0] + pd.Timedelta(days=1))
    assert not any(f.detective == "furnace_holding" for f in findings)


def _quiet_meter(twin):
    idx = pd.date_range("2026-09-01", periods=40*1440, freq="min", tz=twin.cfg.plant.timezone, name="ts")
    r = pd.DataFrame(0., index=idx, columns=twin.readings.columns)
    r["incomer_kw"] = 100.
    r["incomer_kvar"] = 100*np.tan(np.arccos(.985))
    return r


def test_one_off_and_three_day_recurrence(twin, detected):
    r = _quiet_meter(twin)
    day = r.index[-1].normalize()
    for count in (1, 3):
        for offset in range(count):
            a = day - pd.Timedelta(days=offset)
            r.loc[(r.index >= a) & (r.index < a + pd.Timedelta(hours=6)), "compressor"] = 12
        result = run_detectives(r, detected.iloc[:0], twin.cfg, day, day + pd.Timedelta(days=1))
        f = next(f for f in result if f.root_cause == "compressor_night")
        assert f.params["occurrences_28d"] == count
        assert f.rs_per_month == pytest.approx(f.params["rs_per_occurrence"] * count * 30/28)
        assert f.severity == "info"
    assert rupees(123456) == "₹1,23,456"


def test_pf_active_fault_and_resolved_fault(twin, detected):
    r = _quiet_meter(twin)
    day = r.index[-1].normalize()
    mask = r.index >= day
    r.loc[mask, "incomer_kvar"] = 100*np.tan(np.arccos(.92))
    active = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    assert active.rs_per_month == pytest.approx(active.params["rs_per_occurrence"]*30)
    r.loc[r.index >= day+pd.Timedelta(hours=12), "incomer_kvar"] = 100*np.tan(np.arccos(.985))
    fixed = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    assert fixed.rs_per_month == pytest.approx(fixed.params["rs_per_occurrence"]*30/28)
    # A seven-day report must not claim that a resolved earlier fault persists.
    week = run_detectives(r, detected.iloc[:0], twin.cfg, day-pd.Timedelta(days=6), day+pd.Timedelta(days=1))
    historical = next(f for f in week if f.detective == "power_factor")
    assert historical.rs_per_month == pytest.approx(historical.params["mean_rs_per_occurrence"] * historical.params["occurrences_28d"] * 30/28)


def test_md_uses_other_days_monthly_maximum(twin, detected):
    r = _quiet_meter(twin)
    day = r.index[-1].normalize()
    r["incomer_kvar"] = 0.
    prior = (r.index >= day-pd.Timedelta(days=1)+pd.Timedelta(hours=12)) & (r.index < day-pd.Timedelta(days=1)+pd.Timedelta(hours=12, minutes=15))
    spike = (r.index >= day+pd.Timedelta(hours=12)) & (r.index < day+pd.Timedelta(hours=12, minutes=15))
    r.loc[prior, "incomer_kw"] = 1500.
    r.loc[spike, "incomer_kw"] = 1800.
    result = run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1))
    f = next(f for f in result if f.detective == "max_demand")
    assert f.params["other_day_md_kva"] == pytest.approx(1500)
    assert f.rs_per_month == pytest.approx(300*twin.cfg.tariff.demand_rs_per_kva_month)


def test_peak_price_has_feasible_capacity_and_suppresses_optimum(twin):
    from urjalens.detectives import _peak_plan
    from urjalens.model import HEAT_COLUMNS

    day = pd.Timestamp("2026-10-09", tz=twin.cfg.plant.timezone)
    idx = pd.date_range(day, periods=1440, freq="min", name="ts")
    r = pd.DataFrame(0., index=idx, columns=twin.readings.columns)
    starts = pd.date_range(day+pd.Timedelta(hours=9), periods=13, freq="1h")
    rows = []
    for i, start in enumerate(starts):
        end = start+pd.Timedelta(minutes=50)
        r.loc[(idx >= start) & (idx < end), "furnace"] = 1080
        rows.append((str(i), start, end, end, 900., 900., 0., 0., 1080., None, None, np.nan, np.nan))
    h = pd.DataFrame(rows, columns=HEAT_COLUMNS)
    r["incomer_kw"] = r.furnace+100
    r["incomer_kvar"] = r.incomer_kw*np.tan(np.arccos(.985))
    plan = _peak_plan(twin.cfg, day, h, r)
    assert plan and plan["peak_required"] and plan["avoidable_rs"] >= 500
    assert "still occupies peak" in plan["basis"]
    assert plan["heats_to_move"] > 0
    assert plan["avoidable_rs"] == pytest.approx(plan["actual_furnace_cost_rs"]-plan["optimal_furnace_cost_rs"])
    r["furnace"] = 0.
    h["start"] = pd.DatetimeIndex(plan["optimal_starts"])
    for start in h.start:
        r.loc[(idx >= start) & (idx < start+pd.Timedelta(hours=1)), "furnace"] = 900
    h["end"] = h.start+pd.Timedelta(hours=1)
    h["melt_end"] = h.end
    r["incomer_kw"] = r.furnace+100
    r["incomer_kvar"] = r.incomer_kw*np.tan(np.arccos(.985))
    assert not any(f.detective == "peak_melting" for f in run_detectives(r, h, twin.cfg, day, day+pd.Timedelta(days=1)))


def test_condition_health_ignores_tariff_and_supplies_grade_sec(twin, detected):
    day = twin.readings.index[-1].normalize()
    result = machine_health(twin.readings, twin.cfg, day, day+pd.Timedelta(days=1), heats=detected)
    furnace = next(h for h in result if h["channel"] == "furnace")
    assert furnace["status"] == "ok"
    assert set(furnace["metric"]["grade_sec_kwh_per_t"]) == {"FG260", "SG500-7"}
    assert all("tariff" not in h["note"] and "peak" not in h["note"] for h in result)
    # Dust filter clogging, the developing air leak and the overnight cooling
    # bypass (which runs into the final morning) are injected faults on this day.
    assert all(h["status"] == "ok" for h in result if h["channel"] not in ("dust_collector", "compressor", "cooling"))
    cooling = next(h for h in result if h["channel"] == "cooling")
    assert cooling["status"] == "warning"
