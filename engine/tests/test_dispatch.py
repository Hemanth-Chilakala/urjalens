"""Carbon-aware solar scheduling experiment (urjalens.dispatch)."""

from datetime import date
from itertools import combinations

import numpy as np
import pandas as pd
import pytest

from urjalens import dispatch
from urjalens.config import DEFAULT
from urjalens.renewables import pv_profile
from urjalens.scheduler import _datetime, check_plan, cost_of_starts, inputs_from_config, optimise

DAY = date(2026, 11, 3)
FLAT = dispatch.grid_scenario("flat", [(0, 24, 0.675)])
SHAPED = dispatch.grid_scenario("shaped", [(0, 6, 0.74), (6, 10, 0.70), (10, 16, 0.58), (16, 18, 0.68), (18, 24, 0.78)])


def production(kwp=200.0, **kw):
    """The default 5-minute production inputs with a modelled PV profile."""
    probe = inputs_from_config(DEFAULT, DAY, **kw)
    index = pd.DatetimeIndex([_datetime(probe, k) for k in range(len(probe.base_load_kw))])
    pv = pv_profile(index, kwp, DEFAULT).to_numpy() if kwp else None
    return inputs_from_config(DEFAULT, DAY, pv_kw=pv, **kw)


def hourly(**kw):
    """Small hourly instance (one PS, one-slot heats) that brute force can enumerate."""
    hours = 6 + np.arange(16)
    args = dict(slot_minutes=60, heat_slots=1, furnace_kw=900.0, power_factor=1, base_load_kw=np.full(16, 100.0),
                contract_demand_kva=5000, mould_sets_per_hour=None, power_supplies=1, n_heats=4,
                pv_kw=np.round(700 * np.clip(np.sin(np.pi * (hours - 6.5) / 12), 0, None), 3))
    args.update(kw)
    return inputs_from_config(DEFAULT, DAY, **args)


@pytest.fixture(scope="module")
def shaped():
    inp = production()
    return inp, dispatch.experiment(inp, SHAPED, frontier_points=2)


def test_tariff_objective_reproduces_the_default_optimiser_cost(shaped):
    inp, out = shaped
    by = {p["key"]: p for p in out["plans"]}
    default = optimise(inp)
    assert default.status == "optimal"
    assert by["tariff"]["feasible"] and by["carbon"]["feasible"]
    assert by["tariff"]["energy_rs"] == pytest.approx(default.cost_rs, abs=1e-3)
    assert by["tariff"]["energy_rs"] <= by["carbon"]["energy_rs"] + 1e-3
    assert by["carbon"]["carbon_kg"] <= by["tariff"]["carbon_kg"] + 1e-3
    assert out["comparison"]["same_throughput"] is True
    for p in out["plans"]:
        assert p["violations"] == [] and p["heats"] == inp.n_heats


def test_energy_balance_and_solar_accounting(shaped):
    inp, out = shaped
    for p in out["plans"]:
        demand = p["base_kwh"] + p["furnace_kwh"]
        assert p["grid_import_kwh"] + p["pv_self_use_kwh"] == pytest.approx(demand, rel=1e-9)
        assert p["pv_self_use_kwh"] + p["pv_spilled_kwh"] == pytest.approx(p["pv_kwh"], rel=1e-9)
        assert -1e-9 <= p["furnace_on_pv_kwh"] <= min(p["furnace_kwh"], p["pv_self_use_kwh"]) + 1e-9
        assert p["energy_rs"] == pytest.approx(cost_of_starts(inp, p["starts"], p["power_supply"]))
    # Carbon equals the slot-by-slot scenario factor on imports, recomputed independently.
    row = out["series"]
    carbon = sum(r["import_carbon_kw"] * r["ef_t_per_mwh"] for r in row) * inp.slot_minutes / 60
    assert carbon == pytest.approx({p["key"]: p for p in out["plans"]}["carbon"]["carbon_kg"])


def test_frontier_trades_cost_for_carbon_monotonically(shaped):
    _, out = shaped
    points = [p for p in out["frontier"] if p["carbon_kg"] is not None]
    assert points[0]["source"] == "tariff" and points[-1]["source"] == "carbon"
    for p in points:
        if p["cap_kg"] is not None:
            assert p["carbon_kg"] <= p["cap_kg"] + 1e-3
    # Tighter CO2 caps shrink the feasible set, so the least cost can only rise.
    for a, b in zip(points, points[1:]):
        assert b["energy_rs"] >= a["energy_rs"] - 1e-3
    assert points[-1]["carbon_kg"] <= min(p["carbon_kg"] for p in points) + 1e-2


def test_flat_factor_minimises_imports_only():
    inp = production()
    out = dispatch.experiment(inp, FLAT, frontier_points=0)
    by = {p["key"]: p for p in out["plans"]}
    for p in by.values():
        assert p["carbon_kg"] == pytest.approx(p["grid_import_kwh"] * 0.675)
    assert by["carbon"]["grid_import_kwh"] <= by["tariff"]["grid_import_kwh"] + 1e-6


def test_brute_force_optimum_on_a_small_instance():
    inp = hourly()
    w = dispatch._weights(inp, SHAPED, None)
    best = {"tariff": np.inf, "carbon": np.inf}
    for combo in combinations(range(16), inp.n_heats):
        starts = [_datetime(inp, k) for k in combo]
        if check_plan(inp, starts):
            continue
        for key in best:
            best[key] = min(best[key], dispatch._value(inp, w[key], starts, None))
    out = dispatch.experiment(inp, SHAPED, frontier_points=1)
    by = {p["key"]: p for p in out["plans"]}
    assert np.isfinite(best["carbon"])
    assert by["carbon"]["carbon_kg"] == pytest.approx(best["carbon"], abs=1e-3)
    assert by["tariff"]["energy_rs"] == pytest.approx(best["tariff"], abs=1e-3)


def test_user_tariff_equal_to_configured_tariff_gives_the_same_cost():
    inp = hourly()
    t = inp.tariff
    windows = [(a, b, t.energy_rs_per_unit * m) for _, a, b, m in t.bands]
    state = dispatch.tariff_scenario("Copy of configured tariff", windows, t.billing_unit)
    out = dispatch.experiment(inp, SHAPED, state, frontier_points=0)
    by = {p["key"]: p for p in out["plans"]}
    assert by["state_tariff"]["state_energy_rs"] == pytest.approx(by["tariff"]["energy_rs"], abs=1e-3)
    for p in by.values():
        assert p["state_energy_rs"] == pytest.approx(p["energy_rs"], abs=1e-6)
    assert out["state_tariff"]["user_supplied"] is True


def test_without_pv_the_solar_terms_are_zero():
    inp = hourly(pv_kw=None)
    out = dispatch.experiment(inp, SHAPED, frontier_points=0)
    for p in out["plans"]:
        assert p["pv_kwh"] == p["pv_self_use_kwh"] == p["furnace_on_pv_kwh"] == 0
        assert p["grid_import_kwh"] == pytest.approx(p["base_kwh"] + p["furnace_kwh"])


def test_default_plan_is_priced_not_resolved_and_inputs_unchanged():
    inp = hourly()
    before = optimise(inp)
    out = dispatch.experiment(inp, SHAPED, default_plan=(before.starts, before.power_supply), frontier_points=0)
    after = optimise(inp)
    assert after.starts == before.starts and after.cost_rs == pytest.approx(before.cost_rs)
    row = {p["key"]: p for p in out["plans"]}["default"]
    assert row["solver_runs"] == 0 and row["starts"] == before.starts
    assert row["energy_rs"] == pytest.approx(before.cost_rs)


def test_infeasible_request_reports_status_without_numbers():
    inp = hourly(contract_demand_kva=500)
    out = dispatch.experiment(inp, SHAPED, frontier_points=1)
    assert all(not p["feasible"] for p in out["plans"])
    assert out["comparison"] is None and out["frontier"] == []


@pytest.mark.parametrize("windows,message", [
    ([(0, 12, 0.7)], "end at 24"),
    ([(0, 10, 0.7), (11, 24, 0.7)], "contiguous"),
    ([(0, 24, -0.1)], "between 0"),
    ([(0, 24, 2.5)], "between 0"),
    ([(0, 24, float("nan"))], "finite"),
    ([], "1 to 24"),
    ([(i, i + 0.5, 0.7) for i in np.arange(0, 24, 0.5)], "1 to 24"),
])
def test_grid_windows_are_validated(windows, message):
    with pytest.raises(ValueError, match=message):
        dispatch.grid_scenario("x", windows)


def test_tariff_scenario_validation():
    with pytest.raises(ValueError, match="billing_unit"):
        dispatch.tariff_scenario("x", [(0, 24, 7)], "MWh")
    with pytest.raises(ValueError, match="between 0"):
        dispatch.tariff_scenario("x", [(0, 24, 101)])
    with pytest.raises(ValueError, match="frontier_points"):
        dispatch.experiment(hourly(), SHAPED, frontier_points=9)


def test_slot_values_follow_the_slot_start_hour():
    inp = hourly()
    values = dispatch.per_slot(inp, SHAPED.windows)
    assert values[0] == 0.70 and values[4] == 0.58 and values[10] == 0.68 and values[12] == 0.78


def test_presets_are_labelled_scenarios():
    p = dispatch.presets()
    assert p["flat_cea"]["windows"] == [dict(start_hour=0.0, end_hour=24.0, t_co2_per_mwh=0.675)]
    assert "assumption" in p["illustrative_solar_dip"]["basis"].lower()
    for value in p.values():
        dispatch.grid_scenario(value["name"], [(w["start_hour"], w["end_hour"], w["t_co2_per_mwh"]) for w in value["windows"]])
