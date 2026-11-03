"""Auditable heat-start MILP with mould, power-supply and demand constraints."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from math import ceil
from time import perf_counter
from typing import Sequence
from zoneinfo import ZoneInfo

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import csc_matrix, eye, hstack, kron, tril, vstack

from .annual import build_day
from .config import DEFAULT, PlantConfig, Tariff
from .model import ScheduleResult
from .tariff import tod_band, tod_multiplier

# Total tie-break contribution is bounded below one paisa for every schedule.
TIE_BREAK_BUDGET_RS = 0.0001
SLACK_TOLERANCE = 1e-6


@dataclass
class ScheduleInputs:
    day: date
    slot_minutes: int
    horizon_start_hour: float
    horizon_end_hour: float
    n_heats: int
    heat_slots: int
    furnace_kw: float
    power_supplies: int
    tariff: Tariff
    power_factor: float
    base_load_kw: np.ndarray
    pv_kw: np.ndarray | None
    contract_demand_kva: float
    mould_stock0: float
    mould_rate_per_slot: float
    buffer_max: float
    baseline_starts: list[datetime] | None
    tz: str = "Asia/Kolkata"


def _nslots(inp: ScheduleInputs) -> int:
    length = (inp.horizon_end_hour - inp.horizon_start_hour) * 60 / inp.slot_minutes
    if length <= 0 or not np.isclose(length, round(length)):
        raise ValueError("Horizon must contain a positive whole number of slots")
    return int(round(length))


def _origin(inp: ScheduleInputs) -> datetime:
    return datetime.combine(inp.day, time(), tzinfo=ZoneInfo(inp.tz)) + timedelta(hours=inp.horizon_start_hour)


def _datetime(inp: ScheduleInputs, slot: int) -> datetime:
    return _origin(inp) + timedelta(minutes=slot * inp.slot_minutes)


def _normalise(inp: ScheduleInputs, value: datetime | str) -> datetime:
    dt = datetime.fromisoformat(value) if isinstance(value, str) else value
    return dt.replace(tzinfo=ZoneInfo(inp.tz)) if dt.tzinfo is None else dt.astimezone(ZoneInfo(inp.tz))


def _rates(inp: ScheduleInputs) -> np.ndarray:
    return inp.tariff.energy_rs_per_kvah * np.array([
        tod_multiplier(inp.horizon_start_hour + k * inp.slot_minutes / 60, inp.tariff)
        for k in range(_nslots(inp))])


def _validate(inp: ScheduleInputs) -> None:
    for name in ("slot_minutes", "heat_slots", "power_supplies"):
        value = getattr(inp, name)
        if not isinstance(value, (int, np.integer)) or value <= 0:
            raise ValueError(f"{name} must be a positive integer")
    if not isinstance(inp.n_heats, (int, np.integer)) or inp.n_heats < 0:
        raise ValueError("n_heats must be a non-negative integer")
    if not 0 <= inp.horizon_start_hour < inp.horizon_end_hour <= 24:
        raise ValueError("Horizon must lie within one local day")
    if not 0 < inp.power_factor <= 1:
        raise ValueError("power_factor must lie in (0, 1]")
    for name in ("furnace_kw", "contract_demand_kva", "mould_stock0", "mould_rate_per_slot", "buffer_max"):
        value = getattr(inp, name)
        if not np.isfinite(value) or value < 0:
            raise ValueError(f"{name} must be finite and non-negative")
    slots = _nslots(inp)
    for name in ("base_load_kw", "pv_kw"):
        value = getattr(inp, name)
        if value is None and name == "pv_kw":
            continue
        arr = np.asarray(value, dtype=float)
        if arr.shape != (slots,) or not np.isfinite(arr).all() or (arr < 0).any():
            raise ValueError(f"{name} must contain one finite non-negative kW value per slot")
    if not np.isfinite(_rates(inp)).all() or (_rates(inp) < 0).any():
        raise ValueError("Tariff rates must be finite and non-negative")


def _sequential_starts(inp: ScheduleInputs, preferred: Sequence[float]) -> list[datetime]:
    """Place reference starts on available PSs; pack backwards if the tail overflows.

    Reference schedules obey the horizon and PS occupancy, but can violate new
    mould or demand restrictions; their cost remains a useful counterfactual.
    """
    slots, duration = _nslots(inp), inp.heat_slots
    if inp.n_heats > inp.power_supplies * (slots // duration):
        return []
    desired = [int(round((h - inp.horizon_start_hour) * 60 / inp.slot_minutes)) for h in preferred]
    desired = sorted(desired[:inp.n_heats])
    desired.extend([desired[-1] + duration if desired else 0] * (inp.n_heats - len(desired)))
    free = [0] * inp.power_supplies
    allocated = []
    for target in desired:
        ps = min(range(inp.power_supplies), key=lambda f: free[f])
        start = max(0, target, free[ps])
        allocated.append([start, ps])
        free[ps] = start + duration
    for ps in range(inp.power_supplies):
        latest = slots
        for item in reversed(allocated):
            if item[1] == ps:
                item[0] = min(item[0], latest - duration)
                latest = item[0]
    return [_datetime(inp, slot) for slot, _ in sorted(allocated)]


def baseline_starts_from_config(cfg: PlantConfig, day: date, n_heats: int) -> list[datetime]:
    """Configured reference hours mapped to sequential, horizon-feasible PS starts."""
    inp = inputs_from_config(cfg, day, n_heats=n_heats, baseline_starts=[])
    return _sequential_starts(inp, cfg.loads.baseline_heat_start_hours)


def inputs_from_config(cfg: PlantConfig, day: date, *, n_heats: int | None = None,
                       kwh_per_heat: float | None = None, base_load_kw: np.ndarray | None = None,
                       pv_kw: np.ndarray | None = None, slot_minutes: int | None = None,
                       **overrides) -> ScheduleInputs:
    """Build production inputs, conserving heat kWh across average occupied power.

    Duration is melt-equivalent hours + configured after-practice hold median +
    mean tap time, rounded up to a slot. The constant occupied kW is then
    kWh/heat divided by that duration, so hold/tap add no fictitious energy.
    """
    plant = cfg.plant
    slot = cfg.scheduler.slot_minutes if slot_minutes is None else slot_minutes
    n = plant.heats_per_day if n_heats is None else n_heats
    energy = cfg.urjalens.furnace_sec_kwh_per_t * plant.tonnes_per_heat if kwh_per_heat is None else kwh_per_heat
    if energy <= 0 or slot <= 0:
        raise ValueError("kwh_per_heat and slot_minutes must be positive")
    duration_h = (energy / plant.furnace_power_kw + cfg.twin.hold_median_min_after / 60
                  + sum(cfg.twin.tap_off_min_range) / 2 / 60)
    duration = overrides.get("heat_slots", max(1, ceil(duration_h * 60 / slot)))
    start = overrides.get("horizon_start_hour", plant.shift_start_hour)
    end = overrides.get("horizon_end_hour", plant.shift_end_hour)
    slots = int(round((end - start) * 60 / slot))
    if slots < 1:
        raise ValueError("Horizon must contain at least one slot")
    if base_load_kw is None:
        # Static non-furnace forecast; no circular dependence on the chosen plan.
        loads = build_day(cfg.urjalens, cfg.loads.baseline_heat_start_hours, cfg)
        base15 = sum(value for key, value in loads.items() if key != "induction_furnace")
        # Time-weighted averages also support coarser, hourly DP-check inputs.
        edges = start + np.arange(slots + 1) * slot / 60
        cumulative = np.r_[0, np.cumsum(base15) / 4]
        base_load_kw = np.diff(np.interp(edges, np.arange(97) / 4, cumulative)) / (slot / 60)
    args = dict(day=day, slot_minutes=slot, horizon_start_hour=start, horizon_end_hour=end,
                n_heats=n, heat_slots=duration, furnace_kw=energy / (duration * slot / 60),
                power_supplies=plant.furnace_power_supplies, tariff=cfg.tariff,
                power_factor=cfg.urjalens.power_factor, base_load_kw=np.asarray(base_load_kw, dtype=float),
                pv_kw=pv_kw, contract_demand_kva=plant.contract_demand_kva,
                mould_stock0=cfg.scheduler.moulds_initial_stock_heats,
                mould_rate_per_slot=n / slots, buffer_max=cfg.scheduler.mould_buffer_max_heats,
                baseline_starts=None, tz=plant.timezone)
    args.update(overrides)
    inp = ScheduleInputs(**args)
    _validate(inp)
    if inp.baseline_starts is None:
        inp.baseline_starts = _sequential_starts(inp, cfg.loads.baseline_heat_start_hours)
    return inp


def cost_of_starts(inp: ScheduleInputs, starts: Sequence[datetime], ps: Sequence[int] | None = None) -> float:
    """Grid energy charge incl. base load and furnace, kVAh/PF and PV self-use.

    Demand charges and export credits are excluded. Explicit or greedily assigned
    PS occupancy is validated; mould/demand limits are not imposed on a baseline.
    """
    _validate(inp)
    if ps is not None and len(ps) != len(starts):
        raise ValueError("One power-supply index is required per start")
    occupied = np.zeros((inp.power_supplies, _nslots(inp)), dtype=bool)
    pairs = sorted(enumerate(starts), key=lambda pair: _normalise(inp, pair[1]))
    for i, start in pairs:
        position = (_normalise(inp, start) - _origin(inp)).total_seconds() / (inp.slot_minutes * 60)
        slot = int(round(position))
        if not np.isclose(position, slot) or slot < 0 or slot + inp.heat_slots > occupied.shape[1]:
            raise ValueError("Heat starts must be aligned to slots and finish inside the horizon")
        candidates = range(inp.power_supplies) if ps is None else [ps[i]]
        selected = None
        for supply in candidates:
            if not isinstance(supply, (int, np.integer)) or not 0 <= supply < inp.power_supplies:
                raise ValueError("Invalid power-supply index")
            if not occupied[supply, slot:slot + inp.heat_slots].any():
                selected = supply
                break
        if selected is None:
            raise ValueError("Overlapping heats on a power supply")
        occupied[selected, slot:slot + inp.heat_slots] = True
    pv = np.zeros(_nslots(inp)) if inp.pv_kw is None else np.asarray(inp.pv_kw)
    grid = np.maximum(0, np.asarray(inp.base_load_kw) + inp.furnace_kw * occupied.sum(axis=0) - pv)
    return float(np.dot(grid, _rates(inp)) * inp.slot_minutes / 60 / inp.power_factor)


def optimise(inp: ScheduleInputs, time_limit_s: float = 10.0) -> ScheduleResult:
    """Minimise furnace plus base-load grid energy cost (not demand charges).

    y[f,t] starts a heat; its mould is consumed at t+D-1. Readiness is measured
    before that slot starts, and floor stock after that slot's mould production.
    Feasible time-limit incumbents are returned with status ``time_limit``.
    Undefined costs (no feasible plan or unavailable reference) are NaN; consumers
    must check status and sanitise non-finite values before strict JSON encoding.
    """
    began = perf_counter()
    _validate(inp)
    if not np.isfinite(time_limit_s) or time_limit_s <= 0:
        raise ValueError("time_limit_s must be positive")
    slots, duration, supplies = _nslots(inp), inp.heat_slots, inp.power_supplies
    baseline = (inp.baseline_starts if inp.baseline_starts is not None
                else _sequential_starts(inp, DEFAULT.loads.baseline_heat_start_hours))
    baseline = [_normalise(inp, start) for start in baseline]
    baseline_cost = cost_of_starts(inp, baseline) if len(baseline) == inp.n_heats else float("nan")

    def result(status, starts=(), ps=(), cost=float("nan"), binding=()):
        peak = lambda values: sum(tod_band(dt.hour + dt.minute / 60, inp.tariff) == "peak" for dt in values)
        return ScheduleResult(status, inp.slot_minutes, [dt.isoformat() for dt in starts], list(ps), cost,
                              [dt.isoformat() for dt in baseline], baseline_cost, baseline_cost - cost,
                              max(0, peak(baseline) - peak(starts)) if starts else 0,
                              list(binding), (perf_counter() - began) * 1000)

    if inp.n_heats == 0:
        stock_end = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(1, slots + 1)
        over_demand = np.asarray(inp.base_load_kw) > inp.contract_demand_kva * inp.power_factor
        if over_demand.any() or (stock_end > inp.buffer_max).any():
            return result("infeasible")
        return result("optimal", cost=cost_of_starts(inp, []))
    if duration > slots or inp.n_heats > supplies * (slots // duration):
        return result("infeasible")
    choices = slots - duration + 1
    ny = supplies * choices
    # Occupancy O maps per-PS start variables to active[t], including partial tails.
    rows, cols = [], []
    for t in range(choices):
        rows.extend(range(t, t + duration))
        cols.extend([t] * duration)
    occupancy = csc_matrix((np.ones(len(rows)), (rows, cols)), shape=(slots, choices))
    active = hstack([occupancy] * supplies, format="csc")
    taps = csc_matrix((np.ones(choices), (np.arange(choices) + duration - 1, np.arange(choices))),
                      shape=(slots, choices))
    poured = tril(csc_matrix(np.ones((slots, slots))), format="csc") @ hstack([taps] * supplies, format="csc")
    zeros = csc_matrix((slots, slots))
    base = np.asarray(inp.base_load_kw, dtype=float)
    pv = np.zeros(slots) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    count = hstack([csc_matrix(np.ones((1, ny))), csc_matrix((1, slots))], format="csc")
    no_overlap = hstack([kron(eye(supplies), occupancy, format="csc"),
                          csc_matrix((supplies * slots, slots))], format="csc")
    demand = hstack([active * inp.furnace_kw, zeros], format="csc")
    grid = hstack([active * inp.furnace_kw, -eye(slots, format="csc")], format="csc")
    moulds = hstack([poured, zeros], format="csc")
    matrix = vstack([count, no_overlap, demand, grid, moulds], format="csc")
    ready = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots)
    lower = np.r_[inp.n_heats, np.full(supplies * slots + slots * 2, -np.inf),
                  ready + inp.mould_rate_per_slot - inp.buffer_max]
    upper = np.r_[inp.n_heats, np.ones(supplies * slots),
                  inp.contract_demand_kva * inp.power_factor - base, pv - base, ready]
    tie = np.tile(np.arange(choices, dtype=float), supplies)
    tie *= TIE_BREAK_BUDGET_RS / max(1, inp.n_heats * choices)
    objective = np.r_[tie, _rates(inp) * inp.slot_minutes / 60 / inp.power_factor]
    try:
        solution = milp(objective, integrality=np.r_[np.ones(ny), np.zeros(slots)],
                        bounds=Bounds(np.zeros(ny + slots), np.r_[np.ones(ny), np.full(slots, np.inf)]),
                        constraints=LinearConstraint(matrix, lower, upper),
                        options={"time_limit": time_limit_s, "mip_rel_gap": 0.0})
    except (ValueError, RuntimeError):
        return result("error")
    status = {0: "optimal", 1: "time_limit", 2: "infeasible"}.get(solution.status, "error")
    if solution.x is None or status not in ("optimal", "time_limit"):
        return result(status)
    selected = np.flatnonzero(solution.x[:ny] > 0.5)
    y = np.zeros(ny)
    y[selected] = 1
    activity, cumulative = np.asarray(active @ y).ravel(), np.asarray(poured @ y).ravel()
    # Reject an invalid incumbent instead of exposing an infeasible plan.
    if (len(selected) != inp.n_heats or (kron(eye(supplies), occupancy) @ y > 1 + SLACK_TOLERANCE).any()
            or (cumulative > ready + SLACK_TOLERANCE).any()
            or (ready + inp.mould_rate_per_slot - cumulative > inp.buffer_max + SLACK_TOLERANCE).any()
            or (base + inp.furnace_kw * activity > inp.contract_demand_kva * inp.power_factor + SLACK_TOLERANCE).any()):
        return result("error")
    ordered = sorted((int(index % choices), int(index // choices)) for index in selected)
    starts, ps = [_datetime(inp, t) for t, _ in ordered], [f for _, f in ordered]
    # Compact consecutive active slots before presenting constraints to operators.
    ranges = []
    masks = (
        ("Mould readiness limits starts", abs(ready - cumulative) < SLACK_TOLERANCE),
        ("Floor buffer full", abs(ready + inp.mould_rate_per_slot - cumulative - inp.buffer_max) < SLACK_TOLERANCE),
        ("Contract demand binding", abs(inp.contract_demand_kva * inp.power_factor - base - inp.furnace_kw * activity) < SLACK_TOLERANCE),
    )
    for order, (label, mask) in enumerate(masks):
        edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
        for first, last in zip(edges[::2], edges[1::2]):
            start = _datetime(inp, int(first)).strftime("%H:%M")
            end = _datetime(inp, int(last)).strftime("%H:%M")
            ranges.append((int(first), order, f"{label} {start}–{end}"))
    binding = [text for _, _, text in sorted(ranges)[:6]]
    return result(status, starts, ps, cost_of_starts(inp, starts, ps), binding)
