from dataclasses import replace
from datetime import date, datetime, timedelta
from time import perf_counter
from types import SimpleNamespace

import numpy as np
import pytest

from urjalens.config import DEFAULT, ROUND1_TARIFF, TN_HT_2025_26, Tariff
from urjalens.dp import schedule_heats_dp
from urjalens.scheduler import (ScheduleInputs, baseline_starts_from_config, check_plan, configured_starts,
                                cost_of_starts, furnace_profile_kw, inputs_from_config, optimise)
from urjalens.tariff import tod_multiplier

DAY = date(2026, 11, 3)


def hourly(**kwargs):
    # The Round-1 DP produces moulds at n / shift hours, so its cross-check uses
    # mould supply matched to the heat count (mould_sets_per_hour=None).
    args = dict(slot_minutes=60, heat_slots=1, furnace_kw=922.5, power_factor=1,
                base_load_kw=np.zeros(16), contract_demand_kva=5000, mould_sets_per_hour=None)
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


@pytest.mark.parametrize("base_tariff", [ROUND1_TARIFF, TN_HT_2025_26])
@pytest.mark.parametrize("energy_rate", [1.0, 7.5])
def test_round1_milp_equals_dp(energy_rate, base_tariff):
    # The flat hourly profile (no profile_kw) keeps the Round-1 DP cross-check exact.
    inp = hourly(tariff=replace(base_tariff, energy_rs_per_unit=energy_rate))
    assert inp.profile_kw is None
    cost = lambda h: inp.furnace_kw * inp.tariff.energy_rs_per_unit * tod_multiplier(h, inp.tariff)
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
    tariff = ROUND1_TARIFF.with_multipliers(normal=float(rng.uniform(0.5, 1.4)),
                                            solar=float(rng.uniform(0.5, 1.4)),
                                            peak=float(rng.uniform(0.5, 1.4)))
    inp = hourly(n_heats=n, mould_stock0=stock, buffer_max=buffer, tariff=tariff)
    cost = lambda h: inp.furnace_kw * tariff.energy_rs_per_unit * tod_multiplier(h, tariff)
    hours = schedule_heats_dp(n, cost, stock, buffer, 6, 22)
    result = optimise(inp)
    assert_feasible(inp, result)
    assert result.cost_rs == pytest.approx(sum(map(cost, hours)), abs=1e-6)


def assert_profile_feasible(inp, starts, ps=None):
    """Independent check of the per-slot profile: CD, PS overlap, moulds, buffer."""
    origin = datetime.fromisoformat(starts[0]).replace(hour=int(inp.horizon_start_hour), minute=0)
    slots = len(inp.base_load_kw)
    profile = furnace_profile_kw(inp)
    load = np.zeros(slots)
    occupied = np.zeros((inp.power_supplies, slots))
    taps = np.zeros(slots)
    for i, start in enumerate(starts):
        k = round((datetime.fromisoformat(start) - origin).total_seconds() / (inp.slot_minutes * 60))
        assert 0 <= k <= slots - inp.heat_slots
        load[k:k + inp.heat_slots] += profile
        occupied[0 if ps is None else ps[i], k:k + inp.heat_slots] += 1
        taps[k + inp.heat_slots - 1] += 1
    assert occupied.max() <= 1
    assert np.all((inp.base_load_kw + load) / inp.power_factor <= inp.contract_demand_kva + 1e-6)
    assert np.all(np.cumsum(taps) <= inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots) + 1e-6)
    stock = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(1, slots + 1) - np.cumsum(taps)
    assert np.all(stock <= inp.buffer_max + 1e-6)
    return load


def test_production_cycle_profile_and_feasible_reference():
    inp = inputs_from_config(DEFAULT, DAY)
    # R2-D4: 5-minute slots, the p75 twin-physics cycle (~71 min) rounded UP -> 15 slots = 75 min.
    assert inp.slot_minutes == 5 and inp.heat_slots == 15
    assert 68 <= inp.cycle["quantile_minutes"] <= 74
    assert inp.cycle["rounding"] == "up" and "rounded up" in inp.cycle["rounding_policy"]
    assert inp.heat_slots * inp.slot_minutes >= inp.cycle["quantile_minutes"]
    profile = furnace_profile_kw(inp)
    assert profile[0] == pytest.approx(np.mean(DEFAULT.twin.melt_kw_range))
    assert profile[-1] == 0                                   # tap slot
    assert profile[-2] == pytest.approx(np.mean(DEFAULT.twin.hold_kw_range))
    assert profile.sum() * inp.slot_minutes / 60 == pytest.approx(DEFAULT.urjalens.furnace_sec_kwh_per_t * 1.5)   # energy conserved
    started = perf_counter()
    result = optimise(inp)
    assert perf_counter() - started < 3                      # R2-D4 stop rule: about 3 s
    assert_feasible(inp, result)
    assert_profile_feasible(inp, result.starts, result.power_supply)
    # The reference is feasible under the same constraints and is what "Before" shows.
    assert result.reference_feasible and result.reference_violations == []
    assert len(result.baseline_starts) == 12
    assert check_plan(inp, result.baseline_starts) == []
    assert_profile_feasible(inp, result.baseline_starts)
    # 75-min cycle: furnace energy leaves the peak band although no start moves out of it.
    assert result.saving_rs > 0 and result.explanation["peak_kwh_moved"] > 0
    assert result.baseline_cost_rs - result.cost_rs == pytest.approx(result.saving_rs)
    assert result.baseline_starts == [s.isoformat() for s in baseline_starts_from_config(DEFAULT, DAY, 12)]
    assert optimise(inp).starts == result.starts
    # The raw configured hours (60 min apart with a 75-min cycle) are not a valid plan.
    assert any("furnace is free" in v for v in result.configured_violations)
    assert result.configured_starts == [s.isoformat() for s in configured_starts(inp)]


def test_per_slot_contract_demand_uses_the_profile():
    # Six heats only: mould supply matched to the count, or the 5-set floor buffer overflows.
    inp = inputs_from_config(DEFAULT, DAY, n_heats=6, base_load_kw=np.full(16 * 60 // DEFAULT.scheduler.slot_minutes, 300.0),
                             mould_sets_per_hour=None)
    melt = furnace_profile_kw(inp).max()
    assert melt > inp.furnace_kw           # melt kW exceeds the mean occupied kW
    # A CD just above base + melt kW is feasible; just below it is not, although
    # the mean-power (flat) heat would still fit under it.
    ok = replace(inp, contract_demand_kva=(300 + melt) / inp.power_factor + 1)
    assert optimise(ok).status == "optimal"
    tight = replace(inp, contract_demand_kva=(300 + melt) / inp.power_factor - 1)
    assert optimise(tight).status == "infeasible"
    flat = replace(tight, profile_kw=None)
    assert optimise(flat).status == "optimal"


def test_infeasible_reference_suppresses_saving():
    inp = inputs_from_config(DEFAULT, DAY)
    bad = replace(inp, baseline_starts=configured_starts(inp))
    result = optimise(bad)
    assert result.status == "optimal" and not result.reference_feasible
    assert result.reference_violations and np.isnan(result.saving_rs)
    assert result.heats_moved_out_of_peak == 0


def test_reference_is_tariff_blind():
    inp = inputs_from_config(DEFAULT, DAY)
    flat = replace(inp, tariff=TN_HT_2025_26.with_multipliers(peak=1.0, night=1.0))
    assert optimise(inp).baseline_starts == optimise(flat).baseline_starts


def test_two_power_supplies_needed():
    # 18 heats need more moulds than the fixed 0.75 sets/h, so supply is matched to the
    # count; with 4 sets carried over a 5-set buffer would overflow before the first
    # 75-minute heat can tap, so this case allows a 6-set buffer.
    inp = inputs_from_config(DEFAULT, DAY, n_heats=18, power_supplies=2, contract_demand_kva=4000, buffer_max=6,
                             mould_sets_per_hour=None)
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
    flat = ROUND1_TARIFF.with_multipliers(solar=1, peak=1)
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
                 tariff=ROUND1_TARIFF.with_multipliers(solar=1, peak=0.5))
    result = optimise(inp)
    assert_feasible(inp, result)
    assert any("Floor buffer full" in text for text in result.binding_constraints)


@pytest.mark.parametrize("tariff,unit", [(ROUND1_TARIFF, 1 / 0.8), (TN_HT_2025_26, 1.0)])
def test_base_load_and_pf_in_cost(tariff, unit):
    # kVAh billing divides by PF; TN kWh billing does not.
    inp = hourly(n_heats=0, base_load_kw=np.full(16, 100.), power_factor=0.8, tariff=tariff,
                 mould_stock0=0, mould_rate_per_slot=0, buffer_max=0, baseline_starts=[])
    expected = sum(100 * inp.tariff.energy_rs_per_unit * tod_multiplier(h, inp.tariff) * unit
                   for h in range(6, 22))
    assert cost_of_starts(inp, []) == pytest.approx(expected)
    assert optimise(inp).cost_rs == pytest.approx(expected)


def test_invalid_inputs_and_overlap():
    inp = hourly()
    first = configured_starts(inp)[0]
    with pytest.raises(ValueError, match="one finite"):
        optimise(replace(inp, base_load_kw=np.zeros(15)))
    with pytest.raises(ValueError, match="Overlapping"):
        cost_of_starts(inp, [first] * 2)
    with pytest.raises(ValueError, match="aligned"):
        cost_of_starts(inp, [first + timedelta(minutes=1)])
    with pytest.raises(ValueError, match="profile_kw"):
        optimise(replace(inputs_from_config(DEFAULT, DAY), profile_kw=np.zeros(3)))
    # Without an explicit reference the solver builds the feasible reference plan.
    result = optimise(replace(inp, baseline_starts=None))
    assert len(result.baseline_starts) == 12 and result.reference_feasible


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


# ---------------------------------------------------------------- R2-D4

def test_check_plan_handles_a_wholly_pre_shift_start():
    inp = inputs_from_config(DEFAULT, DAY)
    first = configured_starts(inp)[0]
    evening = first.replace(hour=6, minute=0) - timedelta(hours=10)      # 20:00 the evening before
    starts = [evening] + configured_starts(inp)[1:]
    problems = check_plan(inp, starts)            # previously a numpy broadcasting error
    assert any("does not finish inside the shift" in p for p in problems)


def test_five_minute_profile_is_derived_and_energy_preserving():
    from urjalens.cycle import heat_cycle
    five, ten = heat_cycle(DEFAULT, 5), heat_cycle(DEFAULT, 10, rounding="nearest")
    # The 10-minute nearest-slot profile at GPG 50 hold (100 kW) and 905.25 kWh/heat (70 min).
    assert list(ten.profile_kw) == pytest.approx([1160] * 4 + [691.5, 100, 0])
    assert five.minutes == 75 and five.slots == 15 and five.tap_slots == 1
    for cycle in (five, ten, heat_cycle(DEFAULT, 5, cycle_minutes=80), heat_cycle(DEFAULT, 5, kwh_per_heat=975)):
        assert sum(cycle.profile_kw) * cycle.slot_minutes / 60 == pytest.approx(cycle.kwh_per_heat)
        assert max(cycle.profile_kw) <= np.mean(DEFAULT.twin.melt_kw_range) + 1e-9
    assert heat_cycle(DEFAULT, 5, cycle_minutes=70).slots == 14
    assert heat_cycle(DEFAULT, 10).minutes == 80            # rounding up on 10-min slots


def test_mould_supply_is_its_own_assumption():
    ten = inputs_from_config(DEFAULT, DAY, n_heats=10)
    twelve = inputs_from_config(DEFAULT, DAY, n_heats=12)
    assert ten.mould_rate_per_slot == twelve.mould_rate_per_slot == pytest.approx(0.75 * 5 / 60)
    matched = inputs_from_config(DEFAULT, DAY, n_heats=10, mould_sets_per_hour=None)
    assert matched.mould_rate_per_slot == pytest.approx(10 / 16 * 5 / 60)
    assert "independent of the heat count" in ten.mould_basis and "matched" in matched.mould_basis
    # Ten heats at the fixed supply overflow the 5-set floor buffer: reported, not hidden.
    assert optimise(ten).status == "infeasible"
    assert optimise(matched).status == "optimal"


def test_plan_explanation_napkin_arithmetic():
    inp = inputs_from_config(DEFAULT, DAY)
    result = optimise(inp)
    e = result.explanation
    assert e and e["saving_rs"] == pytest.approx(result.saving_rs)
    # kWh billing, no PV: band terms explain the whole saving; base load cancels.
    assert e["band_terms_rs"] == pytest.approx(result.saving_rs, abs=1e-6) and abs(e["other_rs"]) < 1e-6
    peak = next(t for t in e["terms"] if t["band"] == "peak")
    assert peak["rs"] == pytest.approx(e["peak_kwh_moved"] * 7.5 * 0.25)
    assert e["kwh_per_heat"] == pytest.approx(905.25)
    assert "x Rs 7.50 x 25%" in e["napkin"] and e["heats_moved_out_of_peak"] == result.heats_moved_out_of_peak
    assert "start(s)" not in e["napkin"] and "heat-equivalents of 905.3 kWh" in e["napkin"]


def test_sensitivity_rows_and_feasibility():
    from urjalens.scheduler import sensitivity
    table = sensitivity(DEFAULT, DAY, cycles=(70, 80), heats=(13,), stocks=(1,))
    rows = {(r["group"], r["value"]): r for r in table["rows"]}
    default = optimise(inputs_from_config(DEFAULT, DAY))
    assert rows[("default", None)]["saving_rs_day"] == pytest.approx(default.saving_rs)
    assert rows[("cycle", 70)]["cycle_min"] == 70 and rows[("cycle", 80)]["cycle_min"] == 80
    # 13 x 75 min does not fit one supply in 16 h.
    assert rows[("heats", 13)]["saving_rs_day"] is None and not rows[("heats", 13)]["feasible"]
    assert rows[("mould_stock", 1)]["mould_stock0"] == 1
    assert rows[("proposed_bands", None)]["feasible"]
    assert all(r["saving_rs_day"] is None or r["saving_rs_day"] >= -1e-6 for r in table["rows"])
