"""Round-1 is a numeric regression contract, including every incremental measure."""

import json
from dataclasses import asdict, replace
from pathlib import Path

import numpy as np
import pytest

from urjalens.annual import build_day, evaluate, furnace_profile, measures, round1_results, run_scenario, scale_up
from urjalens.config import DEFAULT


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


def test_scale_up_units():
    results = round1_results()
    scaled = scale_up(results)
    assert scaled["base"]["gwh_saved"] == pytest.approx(539.2380952380942)
    assert scaled["base"]["t_co2_saved"] == pytest.approx(388251.4285714274)
    assert scaled["conservative"]["rs_crore_saved"] == pytest.approx(629.4959693047047)
    assert scale_up(results, 0)["base"]["gwh_saved"] == 0
    with pytest.raises(ValueError, match="plants"):
        scale_up(results, -1)


def test_profile_rejects_overflow():
    with pytest.raises(ValueError, match="beyond the day"):
        furnace_profile([23, 23], 650)
