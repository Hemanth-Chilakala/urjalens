from dataclasses import replace
from datetime import date, datetime, timedelta
from time import perf_counter
from types import SimpleNamespace

import numpy as np
import pytest

from urjalens.config import DEFAULT, Tariff
from urjalens.dp import schedule_heats_dp
from urjalens.scheduler import (ScheduleInputs, baseline_starts_from_config, cost_of_starts,
                                inputs_from_config, optimise)
from urjalens.tariff import tod_multiplier

DAY = date(2026, 11, 3)


def hourly(**kwargs):
    args = dict(slot_minutes=60, heat_slots=1, furnace_kw=922.5, power_factor=1,
                base_load_kw=np.zeros(16), contract_demand_kva=5000)
    args.update(kwargs)
    return inputs_from_config(DEFAULT, DAY, **args)


def assert_feasible(inp, result):
    assert result.status == "optimal"
    assert len(result.starts) == inp.n_heats
    origin = datetime.combine(inp.day, datetime.min.time()).replace(
        tzinfo=datetime.fromisoformat(result.starts[0]).tzinfo) + timedelta(hours=inp.horizon_start_hour)
    slots = len(inp.base_load_kw)
    occupied = np.zeros((inp.power_supplies, slots), dtype=int)
    taps = np.zeros(slots)
    for start, ps in zip(result.starts, result.power_supply):
        value = datetime.fromisoformat(start)
        assert value.utcoffset() == timedelta(hours=5, minutes=30)
        k = round((value - origin).total_seconds() / (inp.slot_minutes * 60))
        assert 0 <= k <= slots - inp.heat_slots
        occupied[ps, k:k + inp.heat_slots] += 1
        taps[k + inp.heat_slots - 1] += 1
    assert occupied.max() <= 1
    assert np.all(np.cumsum(taps) <= inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots) + 1e-6)
    stock = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(1, slots + 1) - np.cumsum(taps)
    assert np.all(stock <= inp.buffer_max + 1e-6)
    demand = inp.base_load_kw + inp.furnace_kw * occupied.sum(axis=0)
    assert np.all(demand <= inp.contract_demand_kva * inp.power_factor + 1e-6)
    assert cost_of_starts(inp, result.starts, result.power_supply) == pytest.approx(result.cost_rs)
    return occupied


@pytest.mark.parametrize("energy_rate", [1.0, 7.5])
def test_round1_milp_equals_dp(energy_rate):
    inp = hourly(tariff=replace(DEFAULT.tariff, energy_rs_per_kvah=energy_rate))
    cost = lambda h: inp.furnace_kw * inp.tariff.energy_rs_per_kvah * tod_multiplier(h, inp.tariff)
    hours = schedule_heats_dp(12, cost, 4, 5, 6, 22)
    result = optimise(inp)
    assert_feasible(inp, result)
    assert result.cost_rs == pytest.approx(sum(map(cost, hours)), abs=1e-6)


@pytest.mark.parametrize("seed", range(30))
def test_randomised_milp_equals_dp(seed):
    rng = np.random.default_rng(seed)
    n = int(rng.integers(7, 15))
    stock = int(rng.integers(1, 5))
    buffer = stock + float(rng.uniform(1, 4))
    tariff = replace(DEFAULT.tariff, normal_multiplier=float(rng.uniform(0.5, 1.4)),
                     solar_multiplier=float(rng.uniform(0.5, 1.4)),
                     peak_multiplier=float(rng.uniform(0.5, 1.4)))
    inp = hourly(n_heats=n, mould_stock0=stock, buffer_max=buffer, tariff=tariff)
    cost = lambda h: inp.furnace_kw * tariff.energy_rs_per_kvah * tod_multiplier(h, tariff)
    hours = schedule_heats_dp(n, cost, stock, buffer, 6, 22)
    result = optimise(inp)
    assert_feasible(inp, result)
    assert result.cost_rs == pytest.approx(sum(map(cost, hours)), abs=1e-6)


def test_production_runtime_energy_and_reference():
    inp = inputs_from_config(DEFAULT, DAY)
    assert inp.heat_slots == 4
    assert inp.furnace_kw * inp.heat_slots * inp.slot_minutes / 60 == pytest.approx(615 * 1.5)
    started = perf_counter()
    result = optimise(inp)
    assert perf_counter() - started < 2
    assert_feasible(inp, result)
    assert result.saving_rs > 0 and result.heats_moved_out_of_peak == 4
    assert result.baseline_cost_rs - result.cost_rs == pytest.approx(result.saving_rs)
    assert result.baseline_starts == [s.isoformat() for s in baseline_starts_from_config(DEFAULT, DAY, 12)]
    assert optimise(inp).starts == result.starts


def test_two_power_supplies_needed():
    inp = inputs_from_config(DEFAULT, DAY, n_heats=18, power_supplies=2, contract_demand_kva=4000)
    result = optimise(inp)
    occupied = assert_feasible(inp, result)
    assert set(result.power_supply) == {0, 1}
    assert occupied.sum(axis=0).max() == 2
    assert optimise(replace(inp, power_supplies=1, baseline_starts=[])).status == "infeasible"


def test_binding_demand_and_infeasibility():
    inp = hourly(base_load_kw=np.full(16, 100.0), furnace_kw=800, contract_demand_kva=900)
    result = optimise(inp)
    assert_feasible(inp, result)
    assert any("Contract demand binding" in text for text in result.binding_constraints)
    bad = optimise(replace(inp, contract_demand_kva=899))
    assert bad.status == "infeasible" and bad.starts == []


def test_demand_restricts_simultaneous_power_supplies():
    inp = hourly(n_heats=18, power_supplies=2, furnace_kw=800,
                 base_load_kw=np.full(16, 100.), contract_demand_kva=1700)
    assert_feasible(inp, optimise(inp))
    # Two PSs physically exist but only one may run within the new demand limit.
    result = optimise(replace(inp, contract_demand_kva=900))
    assert result.status == "infeasible" and result.starts == []


def test_pv_moves_heats_toward_midday():
    flat = Tariff(solar_multiplier=1, peak_multiplier=1)
    inp = hourly(n_heats=6, tariff=flat, furnace_kw=800, mould_stock0=6,
                 mould_rate_per_slot=0, buffer_max=6)
    no_pv = optimise(inp)
    pv = np.zeros(16)
    pv[6:12] = 800
    solar_inp = replace(inp, pv_kw=pv)
    solar = optimise(solar_inp)
    assert_feasible(solar_inp, solar)
    assert all(12 <= datetime.fromisoformat(s).hour < 18 for s in solar.starts)
    assert solar.cost_rs == pytest.approx(0, abs=1e-8)
    assert solar.cost_rs < no_pv.cost_rs
    assert np.mean([datetime.fromisoformat(s).hour for s in solar.starts]) > np.mean(
        [datetime.fromisoformat(s).hour for s in no_pv.starts])


def test_tap_not_start_consumes_mould_and_readiness_is_before_slot():
    inp = hourly(n_heats=1, horizon_start_hour=6, horizon_end_hour=8,
                 base_load_kw=np.zeros(2), heat_slots=2, furnace_kw=400,
                 mould_stock0=0, mould_rate_per_slot=1, buffer_max=1)
    result = optimise(inp)
    assert_feasible(inp, result)
    assert datetime.fromisoformat(result.starts[0]).hour == 6
    # At slot 1 only the slot-0 mould is ready. Intra-slot production cannot
    # supply a D=1 heat in slot 0, even though it exists by the end of that slot.
    instant = replace(inp, heat_slots=1, mould_rate_per_slot=0.5, buffer_max=1)
    assert optimise(instant).status == "infeasible"


def test_floor_buffer_binds():
    inp = hourly(n_heats=8, mould_stock0=1, mould_rate_per_slot=0.5, buffer_max=1,
                 tariff=Tariff(solar_multiplier=1, peak_multiplier=0.5))
    result = optimise(inp)
    assert_feasible(inp, result)
    assert any("Floor buffer full" in text for text in result.binding_constraints)


def test_base_load_and_pf_in_cost():
    inp = hourly(n_heats=0, base_load_kw=np.full(16, 100.), power_factor=0.8,
                 mould_stock0=0, mould_rate_per_slot=0, buffer_max=0, baseline_starts=[])
    expected = sum(100 * inp.tariff.energy_rs_per_kvah * tod_multiplier(h, inp.tariff) / 0.8
                   for h in range(6, 22))
    assert cost_of_starts(inp, []) == pytest.approx(expected)
    assert optimise(inp).cost_rs == pytest.approx(expected)


def test_invalid_inputs_and_overlap():
    inp = hourly()
    with pytest.raises(ValueError, match="one finite"):
        optimise(replace(inp, base_load_kw=np.zeros(15)))
    with pytest.raises(ValueError, match="Overlapping"):
        cost_of_starts(inp, [inp.baseline_starts[0]] * 2)
    with pytest.raises(ValueError, match="aligned"):
        cost_of_starts(inp, [inp.baseline_starts[0] + timedelta(minutes=1)])
    # Directly constructed inputs without a baseline receive the default hours
    # mapped to their actual horizon/duration rather than an empty comparator.
    assert len(optimise(replace(inp, baseline_starts=None)).baseline_starts) == 12


def test_time_limit_and_solver_error_statuses(monkeypatch):
    import urjalens.scheduler as scheduler
    inp = hourly()
    for code, expected in ((1, "time_limit"), (2, "infeasible"), (4, "error")):
        monkeypatch.setattr(scheduler, "milp", lambda *args, **kwargs: SimpleNamespace(status=code, x=None))
        result = optimise(inp)
        assert result.status == expected and result.starts == []
    def failure(*args, **kwargs):
        raise RuntimeError("Solver failed")
    monkeypatch.setattr(scheduler, "milp", failure)
    assert optimise(inp).status == "error"


def test_zero_heats_when_heat_duration_exceeds_horizon():
    inp = hourly(n_heats=0, heat_slots=20, mould_stock0=0, mould_rate_per_slot=0,
                 buffer_max=0, baseline_starts=[])
    result = optimise(inp)
    assert result.status == "optimal" and result.starts == [] and result.cost_rs == 0


def test_binding_constraints_are_compact_sorted_ranges():
    inp = hourly(n_heats=12, furnace_kw=800, base_load_kw=np.full(16, 100.), contract_demand_kva=900)
    result = optimise(inp)
    assert 1 <= len(result.binding_constraints) <= 6
    times = []
    for text in result.binding_constraints:
        span = text.split()[-1]
        start, end = span.split("–")
        assert start < end
        times.append(start)
    assert times == sorted(times)
    demand = [text for text in result.binding_constraints if text.startswith("Contract demand")]
    assert demand
    assert any(int(text[-5:-3]) - int(text[-11:-9]) > 1 for text in demand)
