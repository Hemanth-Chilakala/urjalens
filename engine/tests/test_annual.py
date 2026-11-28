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
    assert profile.sum() / 4 == pytest.approx(12 * 1.5 * 650)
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
    assert DEFAULT.tariff.name.startswith("TN HT")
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
    assert gaps.min() >= 69  # no two heats closer than the ~70-min cycle
    tod = next(m for m in tn_results()["measures"] if m["measure"].startswith("ToD"))
    assert 0 < tod["rs_saved"] < 10e5
    # Round-1 keeps the configured hours and the hourly DP.
    assert baseline_heat_hours(round1_config()) == list(cfg.loads.baseline_heat_start_hours)
