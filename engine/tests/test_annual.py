"""Round-1 is a numeric regression contract, including every incremental measure."""

import json
from dataclasses import asdict, replace
from pathlib import Path

import numpy as np
import pytest

from urjalens.annual import (build_day, evaluate, furnace_profile, measures, round1_results, run_scenario,
                             scale_up, tn_results)
from urjalens.config import DEFAULT, ROUND1_TARIFF, TN_HT_2025_26
from urjalens.tariff import demand_charge_rs, tod_band, tod_multiplier


def test_every_round1_number():
    expected = json.loads((Path(__file__).resolve().parents[2] / "prototype/results.json").read_text())
    expected.pop("assumptions")

    def compare(actual, wanted):
        if isinstance(wanted, dict):
            assert actual.keys() == wanted.keys()
            for key in wanted:
                compare(actual[key], wanted[key])
        elif isinstance(wanted, list):
            assert len(actual) == len(wanted)
            for a, b in zip(actual, wanted):
                compare(a, b)
        elif isinstance(wanted, (int, float)):
            assert actual == pytest.approx(wanted, rel=1e-9, abs=0)
        else:
            assert actual == wanted

    compare(round1_results(), expected)


def test_profiles_conserve_heat_energy_and_loads():
    cfg = DEFAULT
    hours = cfg.loads.baseline_heat_start_hours
    profile = furnace_profile(hours, cfg.baseline.furnace_sec_kwh_per_t, cfg)
    assert profile.shape == (96,)
    assert profile.max() <= cfg.plant.furnace_power_kw
    assert profile.sum() / 4 == pytest.approx(12 * 1.5 * cfg.baseline.furnace_sec_kwh_per_t)
    result = evaluate(cfg.baseline, hours)
    assert isinstance(result["_profile_prod"], np.ndarray)
    assert sum(result["kwh_by_load"].values()) == pytest.approx(result["annual_kwh"], abs=1)
    idle = build_day(cfg.urjalens, hours, production=False)
    assert idle["compressors"].sum() == idle["cooling_water"].sum() == 0


def test_custom_config_is_used_and_never_mutated():
    before = asdict(DEFAULT)
    cfg = replace(DEFAULT, plant=replace(DEFAULT.plant, production_days_per_year=240,
                                        non_production_days_per_year=125),
                  loads=replace(DEFAULT.loads, compressor_prod_air_kw=60))
    result = round1_results(cfg)
    assert result["baseline"]["good_castings_t"] == 240 * 12 * 1.5 * 0.65
    assert result["baseline"]["annual_kwh"] != round1_results()["baseline"]["annual_kwh"]
    assert asdict(DEFAULT) == before
    first, second = round1_results(), round1_results()
    assert first == second


def test_measures_are_functional_and_telescoping():
    cfg = DEFAULT
    p, hours = cfg.baseline, list(cfg.loads.baseline_heat_start_hours)
    old_hours = hours.copy()
    for _, apply in measures(cfg, cfg.urjalens):
        p, hours = apply(p, hours)
    assert p == cfg.urjalens
    assert old_hours == list(cfg.loads.baseline_heat_start_hours)
    result = run_scenario(cfg, cfg.urjalens)
    for key, step_key in (("annual_kwh", "kwh_saved"), ("total_cost_rs", "rs_saved")):
        assert sum(s[step_key] for s in result["steps"]) == pytest.approx(
            result["baseline"][key] - result["final"][key])


def test_scale_up_uses_round1_method():
    # 1,000 plants x an average 2 GWh/yr cluster plant x the model's % saving.
    results = tn_results()
    scaled = scale_up(results)
    pct = results["summary"]["kwh_saved_pct"]
    assert scaled["base"]["gwh_saved"] == pytest.approx(1000 * 2.0 * pct)
    assert scaled["base"]["t_co2_saved"] == pytest.approx(1000 * 2.0 * pct * 1000 * 0.675)
    rs_per_kwh = results["baseline"]["total_cost_rs"] / results["baseline"]["annual_kwh"]
    assert scaled["conservative"]["rs_crore_saved"] == pytest.approx(
        2000e6 * rs_per_kwh * results["conservative"]["bill_saved_pct"] / 1e7)
    assert "2 GWh/yr" in scaled["method"]
    assert scale_up(results, 0)["base"]["gwh_saved"] == 0
    with pytest.raises(ValueError, match="plants"):
        scale_up(results, -1)


def test_round1_uses_its_own_tariff_and_ef_whatever_the_live_config():
    assert DEFAULT.tariff.name == "TNERC HT Tariff I (T.O. 7 of 2026)"
    r1 = round1_results()
    assert round(r1["summary"]["bill_saved_rs"] / 1e5, 1) == 83.1
    assert round(r1["summary"]["bill_saved_pct"], 3) == 0.154
    assert round(r1["conservative"]["bill_saved_rs"] / 1e5, 1) == 62.9
    assert round(r1["summary"]["kwh_saved"]) == 539238
    assert round(r1["summary"]["t_co2_saved"]) == 388


def test_tn_bands_floor_and_pf_rule():
    t = TN_HT_2025_26
    assert t.billing_unit == "kWh" and t.energy_rs_per_unit == 7.5 and t.energy_rs_per_kvah == 7.5
    assert [tod_band(h, t) for h in (0, 4.9, 5, 6, 9.9, 10, 17.9, 18, 21.9, 22, 23.9)] == [
        "night", "night", "normal", "peak", "peak", "normal", "normal", "peak", "peak", "night", "night"]
    assert tod_multiplier(7, t) == 1.25 and tod_multiplier(23, t) == 0.95 and tod_multiplier(12, t) == 1.0
    # Demand on max(recorded MD, 90% of 1,900 kVA sanctioned) at Rs 608/kVA/month.
    assert t.floor_kva(1900) == pytest.approx(1710)
    assert demand_charge_rs({"m": 1618}, t, 1900) == pytest.approx(1710 * 608)
    assert demand_charge_rs({"m": 1800}, t, 1900) == pytest.approx(1800 * 608)
    assert demand_charge_rs({"m": 1618}, t) == pytest.approx(1618 * 608)   # no CD: recorded MD only
    assert ROUND1_TARIFF.floor_kva(1900) == 0
    # PF: no charge at or above 0.90; 1% of the energy charge per 0.01 below.
    assert t.pf_penalty_rs(100000, 0.95) == 0 and t.pf_penalty_rs(100000, 0.90) == 0
    assert t.pf_penalty_rs(100000, 0.88) == pytest.approx(2000)
    assert ROUND1_TARIFF.pf_penalty_rs(100000, 0.5) == 0
    with pytest.raises(ValueError):
        replace(t, bands=(("peak", 0.0, 12.0, 1.2),))


def test_tn_scenario_keeps_the_honest_consequences():
    tn = tn_results()
    steps = {m["measure"]: m for m in tn["measures"]}
    # PF/APFC is worth nothing on a TN kWh bill while PF stays >= 0.90.
    assert steps["Power-factor (APFC) tuning"]["rs_saved"] == pytest.approx(0, abs=1e-6)
    # Baseline and after MD are both below the 1,710 kVA floor: no demand saving.
    assert tn["baseline"]["max_demand_kva"] < 1710 and tn["urjalens"]["max_demand_kva"] < 1710
    assert tn["baseline"]["demand_cost_rs"] == pytest.approx(tn["urjalens"]["demand_cost_rs"]) == pytest.approx(12 * 1710 * 608)
    # ToD scheduling is worth less than in Round 1 (both peaks inside the two-shift day).
    r1 = {m["measure"]: m for m in round1_results()["measures"]}
    assert 0 < steps["ToD-aware heat scheduling"]["rs_saved"] < r1["ToD-aware heat scheduling"]["rs_saved"]
    assert 0 < tn["summary"]["bill_saved_rs"] < round1_results()["summary"]["bill_saved_rs"]
    # kWh billing: the energy charge does not depend on PF (above the penalty threshold).
    hours = DEFAULT.loads.baseline_heat_start_hours
    a = evaluate(DEFAULT.baseline, hours)
    b = evaluate(replace(DEFAULT.baseline, power_factor=0.99), hours)
    assert a["energy_cost_rs"] == pytest.approx(b["energy_cost_rs"])
    low = evaluate(replace(DEFAULT.baseline, power_factor=0.88), hours)
    assert low["pf_penalty_rs"] == pytest.approx(a["energy_cost_rs"] * 0.02)
    assert tn["grid_ef_t_per_mwh"] == 0.675


def test_profile_rejects_overflow():
    with pytest.raises(ValueError, match="beyond the day"):
        furnace_profile([23, 23], 650)


def test_tn_annual_tod_uses_the_live_scheduler():
    # The TN annual scenario places heats with the live MILP and measured cycle,
    # so its ToD saving is the Scheduler page's daily saving x production days,
    # not the Round-1 one-heat-per-hour DP.
    from urjalens.annual import baseline_heat_hours, _heat_hours
    from urjalens.config import round1_config
    cfg = DEFAULT
    ref, opt = baseline_heat_hours(cfg), _heat_hours(cfg, cfg.urjalens)
    assert len(ref) == len(opt) == cfg.plant.heats_per_day
    assert min(ref) >= cfg.plant.shift_start_hour and min(opt) >= cfg.plant.shift_start_hour
    gaps = np.diff(sorted(opt)) * 60
    assert gaps.min() >= 75 - 1e-6  # no two heats closer than the 75-min planning cycle
    tod = next(m for m in tn_results()["measures"] if m["measure"].startswith("ToD"))
    assert 0 < tod["rs_saved"] < 10e5
    # Round-1 keeps the configured hours and the hourly DP.
    assert baseline_heat_hours(round1_config()) == list(cfg.loads.baseline_heat_start_hours)


# ---------------------------------------------------------------- R2-D3 / D5 / D7 / D9 / K

@pytest.mark.parametrize("pf, share", [
    (0.90, 0.0), (0.95, 0.0), (0.8999, 0.0001), (0.88, 0.02), (0.85, 0.05),
    (0.8499, 0.015 * 5.01), (0.80, 0.15), (0.75, 0.015 * 15), (0.7499, 0.02 * 15.01), (0.70, 0.40),
    (0.809, 0.1365)])
def test_tn_pf_tiers_para_3_1_1_6(pf, share):
    # Whole deficit from 0.90 at the tier's rate: 1% (0.85-0.90), 1.5% (0.75-0.85), 2% (< 0.75).
    t = TN_HT_2025_26
    assert t.pf_penalty_share(pf) == pytest.approx(share, abs=1e-12)
    assert t.pf_penalty_rs(100_000, pf) == pytest.approx(100_000 * share, abs=1e-6)
    assert ROUND1_TARIFF.pf_penalty_rs(100_000, pf) == 0          # Round 1 has no PF rule
    flat = replace(t, pf_penalty_tiers=None)                       # configurable: flat 1% per 0.01
    assert flat.pf_penalty_share(0.80) == pytest.approx(0.10)


def test_tn_preset_cites_the_order_and_proposed_bands_are_a_scenario():
    from urjalens.config import TN_HT_PROPOSED, proposed_bands_config
    t = TN_HT_2025_26
    for clause in ("3.1.2", "3.1.1.6", "3.1.1.7", "3.1.1.8", "3.1.1.9", "3.1.1.10", "3.1.1.13", "3.1.1.14"):
        assert clause in t.source + t.note
    assert "T.O. No. 7 of 2026" in t.source and "TO122026.pdf" in t.source
    assert "confirm" in t.note and "The Hindu, 25 Jun 2026" in t.note
    assert DEFAULT.tariff.bands == t.bands                         # the live preset is unchanged
    p = TN_HT_PROPOSED
    assert p.status == "Proposed, not ordered (The Hindu, 28 Nov 2026)"
    assert [tod_band(h, p) for h in (1, 5.5, 7, 9, 16.9, 17, 23.5)] == [
        "night", "normal", "peak", "normal", "normal", "peak", "peak"]
    assert proposed_bands_config().tariff.bands == p.bands
    assert "policy scenario" in DEFAULT.uncertainty.peak_multiplier_note


def test_annual_prices_the_slot_profile_without_flooring_starts():
    from urjalens.annual import cycle_furnace_minutes, to_blocks
    from urjalens.cycle import heat_cycle
    cfg = DEFAULT
    minute = cycle_furnace_minutes([7 + 10 / 60], cfg.urjalens.furnace_sec_kwh_per_t, cfg)        # a 07:10 start
    blocks = to_blocks(minute)
    assert blocks.sum() / 4 == pytest.approx(cfg.urjalens.furnace_sec_kwh_per_t * 1.5)                # energy preserved
    assert blocks[28] == pytest.approx(1160 * 5 / 15)              # 07:00-07:15 block holds 5 of 15 minutes
    assert blocks[:29].sum() == pytest.approx(blocks[28])          # nothing billed before 07:10
    day = build_day(cfg.urjalens, [7 + 10 / 60], cfg)
    np.testing.assert_allclose(day["induction_furnace"], blocks)
    hc = heat_cycle(cfg)
    assert np.count_nonzero(minute) == (hc.slots - hc.tap_slots) * hc.slot_minutes


def test_cooling_after_run_wraps_past_midnight():
    from urjalens.annual import cooling_after_run_sensitivity
    cfg = DEFAULT
    late = [19.75]                                                # ends 21:00 incl. tap
    for hours in (2, 4, 6):
        day = build_day(replace(cfg.urjalens, cooling_after_run_h=hours), late, cfg)
        on_minutes = (21 * 60 - 5 - 19.75 * 60) + hours * 60       # first power to power-off + after-run
        assert day["cooling_water"].sum() / 4 * 60 == pytest.approx(on_minutes * cfg.urjalens.cooling_kw)
    six = build_day(replace(cfg.urjalens, cooling_after_run_h=6), late, cfg)["cooling_water"]
    assert six[:8].sum() > 0                                       # 00:00-02:00 of the next day
    rows = cooling_after_run_sensitivity(cfg, hours=(2, 6))
    # 4 extra hours x 24 kW x 300 days at the (night) rate: about Rs 2 lakh, not truncated.
    assert 1.6e5 < rows[0]["cooling_measure_rs"] - rows[1]["cooling_measure_rs"] < 2.4e5


def test_tod_measure_isolates_placement_and_bridge_reconciles():
    from urjalens.annual import scheduler_bridge, tod_step_practices
    tn = tn_results()
    p_tod = tod_step_practices(DEFAULT)
    assert p_tod.furnace_sec_kwh_per_t == DEFAULT.urjalens.furnace_sec_kwh_per_t
    assert p_tod.power_factor == DEFAULT.baseline.power_factor      # APFC comes after scheduling
    bridge = scheduler_bridge()
    tod = next(m for m in tn["measures"] if m["measure"].startswith("ToD"))
    assert bridge["reconciles"] and bridge["annual_tod_measure_rs"] == pytest.approx(tod["rs_saved"])
    assert sum(i["rs_yr"] for i in bridge["items"]) == pytest.approx(tod["rs_saved"])
    items = {i["item"]: i["rs_yr"] for i in bridge["items"]}
    assert abs(items["Furnace priced in 15-minute blocks (energy-preserving averaging)"]) < 1.0
    assert items["Cooling window moves with the plan (interaction)"] > 0


def test_plan_cache_fingerprint_is_bounded_and_feasible_only():
    from urjalens import annual
    from urjalens.scheduler import inputs_from_config
    inp = inputs_from_config(DEFAULT, annual.PLAN_DAY)
    other = replace(inp, base_load_kw=inp.base_load_kw + 1.0)
    assert annual.solver_fingerprint(inp) != annual.solver_fingerprint(other)
    assert annual.solver_fingerprint(inp) != annual.solver_fingerprint(replace(inp, power_factor=0.95))
    assert annual.solver_fingerprint(inp) == annual.solver_fingerprint(replace(inp))
    plans = annual._milp_plans(DEFAULT, DEFAULT.urjalens)
    assert plans["reference"] and plans["optimised"]
    assert len(annual._PLAN_CACHE) <= annual.PLAN_CACHE_MAX
    bad = replace(DEFAULT, plant=replace(DEFAULT.plant, heats_per_day=13))      # 13 x 75 min > 16 h
    before = len(annual._PLAN_CACHE)
    with pytest.raises(ValueError, match="not cached"):
        annual._milp_plans(bad, bad.urjalens)
    assert len(annual._PLAN_CACHE) == before


def test_capex_from_schneider_mrp_and_both_paybacks():
    c = DEFAULT.commercials
    assert c.kit_mrp_rs("starter") == 160_090 and c.kit_mrp_rs("full") == 515_603
    assert c.kit_capex_rs == 700_000 and c.savings_bundle_rs == 800_000 and c.compliance_rs == 1_700_000
    assert c.retrofit_capex_rs == 2_500_000 and c.zero_financed_rs == 1_500_000
    table = c.capex_table()
    assert table["kits"]["full"]["installed_label"] == "planning assumption, no quote"
    assert not any(item["credited_to_tn_savings"] for item in table["compliance_items"])
    s = tn_results()["summary"]
    net = s["net_saving_after_saas_rs"]
    assert s["payback_months_all_capex"] == pytest.approx(3_200_000 / (net / 12))
    assert s["payback_months_savings_bundle"] == pytest.approx(1_500_000 / (net / 12))
    assert "payback_months_kit_only" not in s
    assert "payback_months_kit_only" in round1_results()["summary"]     # Round-1 contract only


def test_lender_downside_for_zero():
    from urjalens.annual import lender_downside
    out = lender_downside(DEFAULT, 300_000)
    assert out["principal_rs"] == 1_500_000 and out["funds"] == ["kit", "savings_bundle"]
    assert out["base"]["receipts_rs_month"] == pytest.approx(90_000)
    assert out["downside"]["receipts_rs_month"] == pytest.approx(72_000)
    assert out["downside"]["receipts_rs_total"] == pytest.approx(72_000 * 36)
    assert out["downside"]["recovers_principal"] is True
    assert out["break_even_shortfall"] == pytest.approx(1 - 1_500_000 / (90_000 * 36))


def test_owner_options_cd_rightsizing_and_green_tariff():
    from urjalens.annual import owner_options
    out = owner_options(DEFAULT, [1663.0] * 12, annual_kwh=1e6)
    rows = {r["contract_demand_kva"]: r for r in out["contract_demand"]["rows"]}
    assert rows[1800]["saving_rs_yr"] == pytest.approx((1710 - 1663) * 608 * 12)
    assert rows[1850]["saving_rs_yr"] == pytest.approx((1710 - 1665) * 608 * 12)
    assert not rows[1750]["levy_risk"]
    risky = owner_options(DEFAULT, [1663.0] * 11 + [1824.5])["contract_demand"]["rows"]
    assert next(r for r in risky if r["contract_demand_kva"] == 1800)["levy_risk"]
    g = out["green_tariff"]
    assert g["extra_rs_per_kwh"] == pytest.approx(0.75) and g["rs_per_t_co2"] == pytest.approx(0.75 / 0.000675)
    assert "not CBAM" in g["scope"] and out["in_headline"] is False


def test_scale_up_label_and_rounded_presentation():
    scaled = scale_up(tn_results())
    assert scaled["label"] == "1,000 similar hypothetical adopters"
    p = scaled["base"]["presentation"]
    assert p["gwh_saved"] == round(scaled["base"]["gwh_saved"])
    assert p["kt_co2_saved"] == round(scaled["base"]["t_co2_saved"] / 1000)
    assert p["rs_crore_saved"] == round(scaled["base"]["rs_crore_saved"])
    assert p["text"].startswith("1,000 similar hypothetical adopters")


def test_payback_scenarios_block():
    from urjalens.annual import payback_scenarios
    from urjalens.cycle import furnace_sec_physics
    block = payback_scenarios(DEFAULT)
    cases = {c["key"]: c for c in block["cases"]}
    assert set(cases) == {"full_adoption", "half_gross_saving", "without_furnace_sec_assumption"}
    # Derived GPG 50 / Otto Junker physics: 33.71L gross -> 11.64 mo all-in, 5.46 mo bundle.
    assert cases["full_adoption"]["payback_months_all_in"] == pytest.approx(11.639883, rel=1e-4)
    assert cases["full_adoption"]["payback_months_savings_bundle"] == pytest.approx(5.456195, rel=1e-4)
    assert cases["half_gross_saving"]["payback_months_all_in"] == pytest.approx(23.799178, rel=1e-4)
    assert cases["half_gross_saving"]["payback_months_savings_bundle"] == pytest.approx(11.155865, rel=1e-4)
    no_sec = cases["without_furnace_sec_assumption"]
    assert no_sec["furnace_sec_after_kwh_per_t_liquid"] == 614.3
    assert no_sec["gross_saving_rs_yr"] < cases["full_adoption"]["gross_saving_rs_yr"]
    assert no_sec["payback_months_all_in"] > cases["full_adoption"]["payback_months_all_in"]
    inputs = block["inputs"]
    assert inputs["furnace_sec_baseline_kwh_per_t_liquid"] == 614.3
    assert inputs["furnace_sec_after_kwh_per_t_liquid"] == 603.5
    assert inputs["annual_liquid_t"] == 5400.0 and inputs["annual_good_t"] == 3510.0
    assert "25,000" in block["capex_cases"]["exclusions"]
    # Config must stay aligned with the physics helper, and every TN measure states its basis.
    phys = furnace_sec_physics(DEFAULT)
    assert DEFAULT.baseline.furnace_sec_kwh_per_t == pytest.approx(phys["baseline_sec_kwh_per_t_liquid"], abs=0.05)
    assert DEFAULT.urjalens.furnace_sec_kwh_per_t == pytest.approx(phys["after_sec_kwh_per_t_liquid"], abs=0.05)
    assert DEFAULT.conservative.furnace_sec_kwh_per_t == pytest.approx(phys["conservative_sec_kwh_per_t_liquid"], abs=0.05)
    assert DEFAULT.uncertainty.furnace_sec_after == phys["uncertainty_sec_after"]
    tn = tn_results(DEFAULT)
    assert all(m.get("basis") and m["basis"].endswith(".") for m in tn["measures"])
    for lines in (tn["measures"], tn["conservative"]["measures"]):
        for m in lines:           # every line's parts add up to the line
            assert m["parts"] and sum(x["kwh"] for x in m["parts"]) == pytest.approx(m["kwh_saved"], abs=1e-6)
            assert all(x["kwh"] >= 0 for x in m["parts"] if not x["label"].startswith("Rounding"))
    leak = next(m for m in tn["measures"] if m["key"] == "air_leaks")
    assert "inspection finds" in leak["basis"] and "saves nothing itself" in leak["basis"]
    half = next(m for m in tn["conservative"]["measures"] if m["key"] == "furnace_holding_lid")
    assert half["basis"].startswith("50% of the derived cut") and half["kwh_saved"] == pytest.approx(5.4 * 5400)
    furn = next(m for m in tn["measures"] if m["key"] == "furnace_holding_lid")
    assert abs(next(x["kwh"] for x in furn["parts"] if x["label"].startswith("Rounding"))) < 300
    assert furn["breakdown"]["avoided_hold_kwh_per_yr"] == pytest.approx(phys["avoided_hold_kwh_per_yr"])
    assert furn["breakdown"]["lid_turnaround_kwh_per_yr"] == pytest.approx(10800.0)
    assert tn["largest_measure"]["key"] == "cooling_interlock"
    assert tn["largest_measure"]["rs_saved"] == max(m["rs_saved"] for m in tn["measures"])
    assert "meters, repairs and compliance equipment together" in tn["summary"]["payback_basis"]["headline"]
