"""Event recall, clean-day specificity, pricing and actionable evidence."""

from dataclasses import replace
from time import perf_counter

import numpy as np
import pandas as pd
import pytest

from urjalens.aggregate import interpolate_short_gaps
from urjalens.config import CHANNELS
from urjalens.detectives import (group_findings, group_totals, machine_health, rank_actions, run_detectives,
                                 score_detectives, score_machine_health, rupees)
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
        # TN kWh billing: a PF dip above 0.90 has no bill value (info, Rs 0).
        # Heats in peak hours are a question: Rs 0 a month, the amount only in to_confirm_rs.
        if f.detective == "peak_melting":
            assert f.kind == "question" and f.rs_per_month == f.kwh_per_month == 0 and f.to_confirm_rs >= 500
        else:
            assert f.to_confirm_rs == 0
            assert (f.rs_per_month >= 0 if f.detective == "power_factor" else f.rs_per_month > 0)
            assert f.kind == ("risk" if f.detective == "max_demand" else "opportunity")
        assert 0 < f.confidence <= 1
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
            assert "demand-charge risk if repeated" in finding.body and "avoidable" not in finding.body
        elif finding.detective == "power_factor":
            # TN kWh billing: PF is priced on the month's PF (para 3.1.1.6), not per day.
            assert f"{rupees(finding.rs_per_month)}/month at month PF" in finding.body
            assert finding.params["pricing"] == "monthly"
        elif finding.kind == "question":
            import re
            assert f"about {rupees(finding.to_confirm_rs)} less" in finding.body
            assert "Simplified whole-day plan" in finding.body and "today" not in finding.body
            assert "would have cost" not in finding.body and not re.search(r"\b\d{2}:\d{2}\b", finding.body)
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
    interpolated = interpolate_short_gaps(twin.readings)
    for evidence in finding.evidence:
        r = interpolated.loc[(interpolated.index >= evidence.start) & (interpolated.index < evidence.end)]
        pf = r.incomer_kw / np.hypot(r.incomer_kw, r.incomer_kvar)
        cost += (r.compressor * twin.cfg.tariff.unit_factor(pf) * rate_rs_per_kvah(r.index, twin.cfg.tariff)).sum() / 60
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
    # TN: price against max(other-day MD, 90% x 1,900 = 1,710 kVA) at Rs 608.
    assert f.params["billable_floor_kva"] == pytest.approx(1710)
    assert f.rs_per_month == pytest.approx((1800 - 1710) * 608)
    assert f.kind == "risk" and f.params["label"] == "demand-charge risk if repeated"
    from urjalens.config import ROUND1_TARIFF
    legacy = next(f for f in run_detectives(r, detected.iloc[:0], replace(twin.cfg, tariff=ROUND1_TARIFF), day, day+pd.Timedelta(days=1)) if f.detective == "max_demand")
    assert legacy.rs_per_month == pytest.approx(300 * 600)
    # A spike below the floor is no risk at all.
    r.loc[spike, "incomer_kw"] = 1700.
    assert not any(f.detective == "max_demand" for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)))


def test_peak_price_has_feasible_capacity_and_suppresses_optimum(twin):
    from urjalens.detectives import _peak_plan
    from urjalens.model import HEAT_COLUMNS

    day = pd.Timestamp("2026-10-09", tz=twin.cfg.plant.timezone)
    idx = pd.date_range(day, periods=1440, freq="min", name="ts")
    r = pd.DataFrame(0., index=idx, columns=twin.readings.columns)
    starts = pd.date_range(day+pd.Timedelta(hours=12), periods=10, freq="1h")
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
    assert "still occupies peak" in plan["basis"] and "A question, not a saving" in plan["basis"]
    assert plan["heats_to_move"] == len(plan["moved_heats"]) > 0
    assert all(m["peak_min_avoided"] > 0 for m in plan["moved_heats"])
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


def test_peak_melting_asks_and_claims_nothing(findings):
    import re
    from urjalens.detectives import peak_question
    asked = [f for f in findings if f.detective == "peak_melting"]
    assert asked
    for f in asked:
        assert f.title.endswith("ran in peak hours") and "?" in f.body
        assert "Simplified whole-day plan: about \u20b9" in f.body
        assert "Check moulds and furnace." in f.body
        assert "move_to" not in f.params and not re.search(r"\b\d{2}:\d{2}\b", f.body)
        assert f.params["rs_per_occurrence"] == f.params["rs_per_day"] == f.params["rs_per_month"] == 0
        assert f.params["to_confirm_rs"] == f.to_confirm_rs == pytest.approx(f.params["avoidable_rs"])
        assert f.severity == "info"
    cards = group_findings([dict(f.to_dict(), status="open") for f in asked])
    totals = group_totals(cards)
    assert totals["opportunity_rs_per_month"] == totals["risk_rs_per_month"] == 0
    assert totals["questions"] == 1 and totals["to_confirm_rs"] > 0 and "1 question to confirm" in totals["text"]

    def ask(*moves):
        heats = [{"heat_no": n, "could_run_at": t, "earlier": e} for n, t, e in moves]
        return peak_question({"moved_heats": heats, "avoidable_rs": 2050.4})[1]
    assert ask((5, "16:10", True)) == (
        "Heat 5 ran in peak hours. Move sequence earlier? "
        "Simplified whole-day plan: about \u20b92,050 less. Check moulds and furnace.")
    assert ask((1, "10:00", False), (2, "11:10", False)) == (
        "Heats 1 and 2 ran in peak hours. Move sequence later? "
        "Simplified whole-day plan: about \u20b92,050 less. Check moulds and furnace.")
    mixed = ask((1, "10:00", False), (2, "11:10", False), (11, "15:00", True), (12, "16:10", True))
    assert mixed.startswith("4 heats ran in peak hours. Move sequence off peak?")
    assert not re.search(r"\b\d{2}:\d{2}\b", mixed)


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


def test_pf_finding_is_info_with_no_tn_charge_above_threshold(twin, detected):
    r = _quiet_meter(twin)
    day = r.index[-1].normalize()
    r.loc[r.index >= day, "incomer_kvar"] = 100*np.tan(np.arccos(.92))
    f = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    assert f.rs_per_month == 0 and f.severity == "info"
    assert "no TN charge until PF < 0.90" in f.body
    # One bad day does not breach the MONTHLY threshold: still Rs 0 information.
    r.loc[r.index >= day, "incomer_kvar"] = 100*np.tan(np.arccos(.85))
    one_day = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    assert one_day.rs_per_month == 0 and one_day.params["month_pf"] > 0.9
    # A whole month at PF 0.86: projected month energy charge x 4 points x 1% (para 3.1.1.6).
    month_start = day.replace(day=1)
    r.loc[r.index >= month_start, "incomer_kvar"] = 100*np.tan(np.arccos(.86))
    low = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    rates = rate_rs_per_kvah(r.loc[(r.index >= month_start) & (r.index < day + pd.Timedelta(days=1))].index, twin.cfg.tariff)
    projected = float((100 * rates).sum() / 60) * day.days_in_month / day.day
    assert low.params["month_pf"] == pytest.approx(0.86, abs=1e-6)
    assert low.rs_per_month == pytest.approx(projected * .04, rel=1e-3)
    assert low.rs_per_month == low.params["rs_per_occurrence"]          # monthly: no recurrence multiplier
    # 0.80 for the month: 10 points x 1.5% = 15% (the tier applies to the whole deficit).
    r.loc[r.index >= month_start, "incomer_kvar"] = 100*np.tan(np.arccos(.80))
    tier = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day+pd.Timedelta(days=1)) if f.detective == "power_factor")
    assert tier.rs_per_month == pytest.approx(projected * .15, rel=1e-3)


def test_spike_risk_is_priced_against_the_floor(twin, findings):
    spike = next(f for f in findings if f.detective == "max_demand")
    p = spike.params
    assert p["comparator_kva"] == pytest.approx(max(p["other_day_md_kva"], 1710))
    assert spike.rs_per_month == pytest.approx((p["max_kva"] - p["comparator_kva"]) * 608)
    event = twin.events.loc[twin.events.type == "demand_spike"].iloc[0]
    assert event.start.hour >= 6                      # injected while the sand plant runs


def test_no_overlapping_cooling_or_compressor_pricing(twin, findings):
    # One cooling finding only, never an isolation instruction for cooling.
    assert not any(f.detective == "off_shift_idle" and f.channel == "cooling" for f in findings)
    for f in findings:
        if f.channel == "cooling":
            assert "isolate" not in (f.body + f.title).lower()
    cooling = [f for f in findings if f.detective == "cooling_after_run"]
    assert cooling and all("OEM" in f.body for f in cooling)
    # Leak minutes (shift) and compressor idle minutes (off-shift) never overlap.
    def minutes(f):
        out = set()
        for e in f.evidence:
            out |= set(pd.date_range(e.start, e.end, freq="min", inclusive="left"))
        return out
    by_day = {}
    for f in findings:
        if f.channel == "compressor" and f.detective in ("compressor_leak", "off_shift_idle"):
            by_day.setdefault(pd.Timestamp(f.evidence[0].start).date(), []).append(f)
    checked = 0
    for day_findings in by_day.values():
        leak = [f for f in day_findings if f.detective == "compressor_leak"]
        idle = [f for f in day_findings if f.detective == "off_shift_idle"]
        if leak and idle:
            checked += 1
            assert not (minutes(leak[0]) & minutes(idle[0]))
    assert checked > 0


def test_clipped_window_prices_the_full_daily_occurrence(twin, detected):
    day = twin.readings.index[-1].normalize() - pd.Timedelta(days=1)
    full = run_detectives(twin.readings, detected, twin.cfg, day, day + pd.Timedelta(days=1))
    clipped = run_detectives(twin.readings, detected, twin.cfg, day + pd.Timedelta(hours=14), day + pd.Timedelta(days=1))
    full_by_id = {f.id: f for f in full}
    assert clipped
    for f in clipped:
        assert f.id in full_by_id
        assert f.params["rs_per_occurrence"] == pytest.approx(full_by_id[f.id].params["rs_per_occurrence"])


def test_grouping_and_totals_do_not_double_count(findings):
    dicts = [dict(f.to_dict(), status="open") for f in findings]
    cards = group_findings(dicts)
    assert len({c["root_cause"] for c in cards}) == len(cards)
    for card in cards:
        members = [d for d in dicts if d["root_cause"] == card["root_cause"]]
        assert card["occurrences"] == len(members) and sorted(card["group_ids"]) == sorted(d["id"] for d in members)
        # One fixed trailing price per cause: the latest occurrence's, with its own params.
        latest = max(members, key=lambda d: (d["evidence"][0]["start"], d["id"]))
        assert card["rs_per_month"] == pytest.approx(latest["rs_per_month"])
        assert card["params"]["rs_per_month"] == pytest.approx(card["rs_per_month"])
        assert card["first_seen"] <= card["last_seen"]
    totals = group_totals(cards)
    assert totals["opportunity_rs_per_month"] == pytest.approx(
        sum(c["rs_per_month"] for c in cards if c["kind"] == "opportunity"))
    assert totals["opportunity_root_causes"] + totals["risk_root_causes"] + totals["information_items"] + totals["questions"] == totals["root_causes"]
    assert totals["to_confirm_rs"] == pytest.approx(sum(c["to_confirm_rs"] for c in cards if c["kind"] == "question"))
    assert totals["text"].startswith(f"{totals['opportunity_root_causes']} opportunity root cause")
    assert totals["risk_rs_per_month"] == pytest.approx(sum(c["rs_per_month"] for c in cards if c["kind"] == "risk"))
    assert totals["opportunity_rs_per_month"] < sum(d["rs_per_month"] for d in dicts if d["kind"] == "opportunity")
    done = [dict(c, status="done") if c["kind"] == "risk" else c for c in cards]
    assert group_totals(done)["risk_rs_per_month"] == 0


def test_same_price_in_24h_and_30d_views(twin, detected):
    end = twin.readings.index[-1] + pd.Timedelta(minutes=1)
    day = twin.readings.index[-1].normalize()
    short = group_findings([f.to_dict() for f in run_detectives(twin.readings, detected, twin.cfg, day, end)])
    long = group_findings([f.to_dict() for f in run_detectives(twin.readings, detected, twin.cfg, end - pd.Timedelta(days=30), end)])
    by_cause = {c["root_cause"]: c for c in long}
    assert short
    for card in short:
        assert card["rs_per_month"] == pytest.approx(by_cause[card["root_cause"]]["rs_per_month"])


def test_hold_evidence_names_the_heat_and_its_own_sec(twin, detected, findings):
    hold = [f for f in findings if f.detective == "furnace_holding"]
    assert hold
    f = hold[-1]
    assert f.params["alert_hold_min"] == pytest.approx(17.5) and f.params["flag_hold_min"] == 15
    assert "inbox" in f.params["thresholds"]["inbox_purpose"].lower() and "flag" in f.params["thresholds"]["flag_purpose"].lower()
    ev = f.evidence[0]
    assert ev.heat_id and ev.detail.startswith(f"Heat {ev.heat_id}")
    heat = detected.loc[detected.heat_id == ev.heat_id].iloc[0]
    if pd.notna(heat.sec_kwh_per_t):
        assert ev.meta["sec_kwh_per_t"] == pytest.approx(heat.sec_kwh_per_t)
        assert ev.meta["practice_target_kwh_per_t"] == twin.cfg.heat_targets.practice_sec_kwh_per_t[heat.grade]
    assert "matched SEC" not in ev.detail                       # period averages live in a separate summary
    assert f.params["period_summary"]["note"].startswith("Window averages")


def test_leak_is_labelled_an_electrical_proxy(findings):
    leak = next(f for f in findings if f.detective == "compressor_leak")
    assert leak.params["measurement"] == "electrical proxy (no airflow measured)"
    assert "proxy" in leak.title.lower() and "electrical proxy" in leak.params["basis"]


def test_demand_risk_compares_the_same_days_other_blocks(twin, detected):
    r = _quiet_meter(twin)
    day = r.index[-1].normalize()
    r["incomer_kvar"] = 0.
    first = (r.index >= day + pd.Timedelta(hours=9)) & (r.index < day + pd.Timedelta(hours=9, minutes=15))
    spike = (r.index >= day + pd.Timedelta(hours=12)) & (r.index < day + pd.Timedelta(hours=12, minutes=15))
    r.loc[first, "incomer_kw"] = 1780.
    r.loc[spike, "incomer_kw"] = 1820.
    f = next(f for f in run_detectives(r, detected.iloc[:0], twin.cfg, day, day + pd.Timedelta(days=1)) if f.detective == "max_demand")
    # Removing the 1,820 kVA block leaves the same day's 1,780 kVA block as the MD.
    assert f.params["same_day_other_block_kva"] == pytest.approx(1780)
    assert f.rs_per_month == pytest.approx((1820 - 1780) * 608)
