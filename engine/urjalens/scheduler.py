"""Auditable heat-start MILP with a per-slot furnace profile and a feasible reference.

Each heat occupies ``heat_slots`` consecutive slots on one power supply and draws
``profile_kw[j]`` in its j-th slot (melt kW, hold kW, then 0 kW for the tap). The
contract-demand constraint and the grid cost both use that profile. Without a
profile (``profile_kw=None``) every occupied slot draws ``furnace_kw``: the flat
Round-1 representation, which keeps the MILP = DP cross-check exact.

The reference ("Before") plan is itself a MILP: the tariff-blind plan, under the
same constraints, whose sorted starts are nearest (L1, in minutes) to the plant's
usual start hours. Savings are reported only when that reference is feasible.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from math import ceil
from time import perf_counter
from typing import Sequence
from zoneinfo import ZoneInfo

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import csc_matrix, eye, hstack, kron, tril, vstack

from .annual import build_day
from .config import DEFAULT, PlantConfig, Practices, Tariff, proposed_bands_config
from .cycle import heat_cycle
from .model import ScheduleResult
from .tariff import tod_band, tod_multiplier

# Total tie-break contribution is bounded below one paisa for every schedule.
TIE_BREAK_BUDGET_RS = 0.0001
SLACK_TOLERANCE = 1e-6
REFERENCE_METHOD = "tariff-blind feasible plan nearest the usual start hours"
# Assumption: extra usual start hours used when more heats than configured hours are planned.
EXTRA_PREFERRED_HOURS = (13, 14, 17, 6, 22)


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
    profile_kw: np.ndarray | None = None
    preferred_hours: tuple | None = None
    cycle: dict | None = field(default=None, repr=False)
    mould_basis: str = ""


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
    """Rs per billed unit (kWh or kVAh) in each slot, from the slot's start hour."""
    return inp.tariff.energy_rs_per_unit * np.array([
        tod_multiplier(inp.horizon_start_hour + k * inp.slot_minutes / 60, inp.tariff)
        for k in range(_nslots(inp))])


def _unit(inp: ScheduleInputs) -> float:
    """Billed units per kWh: 1/PF for kVAh billing, 1 for kWh billing."""
    return float(inp.tariff.unit_factor(inp.power_factor))


def furnace_profile_kw(inp: ScheduleInputs) -> np.ndarray:
    """Per-slot kW of one heat; flat ``furnace_kw`` when no profile is given."""
    if inp.profile_kw is None:
        return np.full(inp.heat_slots, float(inp.furnace_kw))
    return np.asarray(inp.profile_kw, dtype=float)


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
    if inp.profile_kw is not None:
        profile = np.asarray(inp.profile_kw, dtype=float)
        if profile.shape != (inp.heat_slots,) or not np.isfinite(profile).all() or (profile < 0).any():
            raise ValueError("profile_kw must contain one finite non-negative kW value per heat slot")
    if not np.isfinite(_rates(inp)).all() or (_rates(inp) < 0).any():
        raise ValueError("Tariff rates must be finite and non-negative")


def preferred_start_hours(cfg: PlantConfig, n_heats: int) -> list[float]:
    """The plant's usual start hours for ``n_heats`` heats.

    Fewer heats keep an even spread of the configured hours (so the reference
    is not given fewer peak starts by truncation); more heats add usual extra
    hours in a fixed order.
    """
    hours = sorted(float(h) for h in cfg.loads.baseline_heat_start_hours)
    if n_heats <= 0:
        return []
    if n_heats <= len(hours):
        picks = np.round(np.linspace(0, len(hours) - 1, n_heats)).astype(int)
        return [hours[i] for i in picks]
    extra = [float(h) for h in EXTRA_PREFERRED_HOURS if float(h) not in hours]
    while len(hours) + len(extra) < n_heats:
        extra.append(extra[-1] if extra else hours[-1])
    return sorted(hours + extra[:n_heats - len(hours)])


def _slot_of(inp: ScheduleInputs, hour: float) -> int:
    return int(round((hour - inp.horizon_start_hour) * 60 / inp.slot_minutes))


def configured_starts(inp: ScheduleInputs) -> list[datetime]:
    """The raw configured plan: usual start hours mapped to slots, not repaired."""
    hours = inp.preferred_hours if inp.preferred_hours is not None else preferred_start_hours(DEFAULT, inp.n_heats)
    return [_datetime(inp, _slot_of(inp, h)) for h in sorted(hours)[:inp.n_heats]]


def _sequential_starts(inp: ScheduleInputs, preferred: Sequence[float]) -> list[datetime]:
    """Place starts on available PSs, packing backwards if the tail overflows (legacy helper)."""
    slots, duration = _nslots(inp), inp.heat_slots
    if inp.n_heats > inp.power_supplies * (slots // duration):
        return []
    desired = [_slot_of(inp, h) for h in preferred]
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


def _ranges(inp: ScheduleInputs, mask: np.ndarray) -> list[str]:
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    out = []
    for first, last in zip(edges[::2], edges[1::2]):
        out.append(f"{_datetime(inp, int(first)):%H:%M}\u2013{_datetime(inp, int(last)):%H:%M}")
    return out


def check_plan(inp: ScheduleInputs, starts: Sequence[datetime | str]) -> list[str]:
    """Every constraint violation of a plan, as short operator-readable strings.

    Checks count, slot alignment, horizon, one heat per power supply at a time
    (greedy assignment), mould readiness before each tap, the floor buffer and
    contract demand with the per-slot furnace profile. An empty list = feasible.
    """
    _validate(inp)
    slots, duration = _nslots(inp), inp.heat_slots
    problems = []
    if len(starts) != inp.n_heats:
        problems.append(f"{len(starts)} heats planned, {inp.n_heats} required")
    positions = []
    for start in sorted(_normalise(inp, s) for s in starts):
        position = (start - _origin(inp)).total_seconds() / (inp.slot_minutes * 60)
        slot = int(round(position))
        if not np.isclose(position, slot):
            problems.append(f"Start {start:%H:%M} is not on a {inp.slot_minutes}-min slot")
        if slot < 0 or slot + duration > slots:
            problems.append(f"Heat at {start:%H:%M} does not finish inside the shift")
        positions.append(slot)
    free = [-10 ** 9] * inp.power_supplies
    overlaps = []
    for slot in positions:
        ps = min(range(inp.power_supplies), key=lambda f: free[f])
        if slot < free[ps]:
            overlaps.append(_datetime(inp, slot))
        free[ps] = max(free[ps], slot) + duration
    if overlaps:
        problems.append(f"{len(overlaps)} heats start before the furnace is free (cycle {duration * inp.slot_minutes} min), first at {overlaps[0]:%H:%M}")
    taps = np.zeros(slots)
    furnace = np.zeros(slots)
    profile = furnace_profile_kw(inp)
    for slot in positions:
        a, b = max(0, slot), min(slots, slot + duration)
        if b > a:       # a heat wholly before (or after) the horizon adds no load inside it
            furnace[a:b] += profile[a - slot:b - slot]
        if 0 <= slot + duration - 1 < slots:
            taps[slot + duration - 1] += 1
    tapped = np.cumsum(taps)
    ready = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots)
    short = tapped > ready + SLACK_TOLERANCE
    if short.any():
        problems.append("Moulds not ready for a tap at " + ", ".join(_ranges(inp, short)[:3])
                        + f" (short by up to {float((tapped - ready).max()):.1f} sets)")
    stock = ready + inp.mould_rate_per_slot - tapped
    over = stock > inp.buffer_max + SLACK_TOLERANCE
    if over.any():
        problems.append("Floor buffer exceeded at " + ", ".join(_ranges(inp, over)[:3])
                        + f" (up to {float(stock.max()):.2f} sets vs {inp.buffer_max:g})")
    demand = (np.asarray(inp.base_load_kw) + furnace) / inp.power_factor
    high = demand > inp.contract_demand_kva + SLACK_TOLERANCE
    if high.any():
        problems.append("Contract demand exceeded at " + ", ".join(_ranges(inp, high)[:3])
                        + f" (up to {float(demand.max()):,.0f} kVA vs {inp.contract_demand_kva:,.0f})")
    return problems


def baseline_starts_from_config(cfg: PlantConfig, day: date, n_heats: int) -> list[datetime]:
    """The feasible reference plan for the configured usual start hours (empty if none)."""
    inp = inputs_from_config(cfg, day, n_heats=n_heats)
    status, starts, _ = reference_plan(inp)
    return starts if status in ("optimal", "time_limit") else []


def inputs_from_config(cfg: PlantConfig, day: date, *, n_heats: int | None = None,
                       kwh_per_heat: float | None = None, base_load_kw: np.ndarray | None = None,
                       pv_kw: np.ndarray | None = None, slot_minutes: int | None = None,
                       practices: Practices | None = None, mould_sets_per_hour="config",
                       cycle_minutes: float | None = None, **overrides) -> ScheduleInputs:
    """Build production inputs.

    By default the heat cycle and its per-slot profile come from the twin heat
    physics (``cycle.heat_cycle``): p75 cycle rounded UP to slots, melt kW for
    melt slots, hold kW, 0 kW tap, conserving kWh/heat. Passing ``heat_slots`` or
    ``furnace_kw`` without ``profile_kw`` selects the legacy flat profile: the
    constant occupied kW is kWh/heat divided by the duration.

    ``practices`` (default: after-practice ``cfg.urjalens``) supplies the static
    non-furnace load forecast, the PF and the default kWh/heat. Mould supply is
    its own assumption: ``mould_sets_per_hour`` (default
    ``cfg.scheduler.mould_supply_sets_per_hour``; ``None`` = matched to the heat
    count, n / shift hours). An explicit ``mould_rate_per_slot`` override wins.
    """
    plant = cfg.plant
    practices = cfg.urjalens if practices is None else practices
    slot = cfg.scheduler.slot_minutes if slot_minutes is None else slot_minutes
    n = plant.heats_per_day if n_heats is None else n_heats
    energy = practices.furnace_sec_kwh_per_t * plant.tonnes_per_heat if kwh_per_heat is None else kwh_per_heat
    if energy <= 0 or slot <= 0:
        raise ValueError("kwh_per_heat and slot_minutes must be positive")
    physical = not ({"heat_slots", "furnace_kw"} & set(overrides)) or "profile_kw" in overrides
    cycle = None
    if physical and "profile_kw" not in overrides:
        hc = heat_cycle(cfg, slot, energy, cycle_minutes=cycle_minutes)
        cycle = hc.to_dict()
        duration = hc.slots
        profile = np.asarray(hc.profile_kw)
    else:
        duration_h = (energy / plant.furnace_power_kw + cfg.twin.hold_median_min_after / 60
                      + sum(cfg.twin.tap_off_min_range) / 2 / 60)
        duration = overrides.get("heat_slots", max(1, ceil(duration_h * 60 / slot)))
        profile = overrides.get("profile_kw")
    start = overrides.get("horizon_start_hour", plant.shift_start_hour)
    end = overrides.get("horizon_end_hour", plant.shift_end_hour)
    slots = int(round((end - start) * 60 / slot))
    if slots < 1:
        raise ValueError("Horizon must contain at least one slot")
    if base_load_kw is None:
        # Static non-furnace forecast for the practices being priced; no circular
        # dependence on the chosen plan.
        loads = build_day(practices, cfg.loads.baseline_heat_start_hours, cfg)
        base15 = sum(value for key, value in loads.items() if key != "induction_furnace")
        # Time-weighted averages also support coarser, hourly DP-check inputs.
        edges = start + np.arange(slots + 1) * slot / 60
        cumulative = np.r_[0, np.cumsum(base15) / 4]
        base_load_kw = np.diff(np.interp(edges, np.arange(97) / 4, cumulative)) / (slot / 60)
    rate_h = cfg.scheduler.mould_supply_sets_per_hour if mould_sets_per_hour == "config" else mould_sets_per_hour
    hours = slots * slot / 60
    if rate_h is None:
        rate_h = n / hours
        mould_basis = f"Mould supply matched to the heat count: {n} sets over {hours:g} h = {rate_h:.3f} sets/h."
    else:
        rate_h = float(rate_h)
        if not np.isfinite(rate_h) or rate_h < 0:
            raise ValueError("mould_sets_per_hour must be finite and non-negative")
        mould_basis = (f"Mould supply {rate_h:g} sets/h, an assumption independent of the heat count "
                       f"(0.75 = 12 heats over the 16-hour shift).")
    args = dict(day=day, slot_minutes=slot, horizon_start_hour=start, horizon_end_hour=end,
                n_heats=n, heat_slots=duration, furnace_kw=energy / (duration * slot / 60),
                power_supplies=plant.furnace_power_supplies, tariff=cfg.tariff,
                power_factor=practices.power_factor, base_load_kw=np.asarray(base_load_kw, dtype=float),
                pv_kw=pv_kw, contract_demand_kva=plant.contract_demand_kva,
                mould_stock0=cfg.scheduler.moulds_initial_stock_heats,
                mould_rate_per_slot=rate_h * slot / 60, buffer_max=cfg.scheduler.mould_buffer_max_heats,
                baseline_starts=None, tz=plant.timezone,
                profile_kw=None if profile is None else np.asarray(profile, dtype=float),
                preferred_hours=tuple(preferred_start_hours(cfg, n)), cycle=cycle, mould_basis=mould_basis)
    args.update({k: v for k, v in overrides.items()})
    if "profile_kw" in overrides and overrides["profile_kw"] is not None:
        args["profile_kw"] = np.asarray(overrides["profile_kw"], dtype=float)
    inp = ScheduleInputs(**args)
    _validate(inp)
    return inp


def _furnace_load(inp: ScheduleInputs, starts: Sequence, ps: Sequence[int] | None = None) -> np.ndarray:
    """Furnace kW per slot for validated starts, after PS-occupancy checks."""
    occupied = np.zeros((inp.power_supplies, _nslots(inp)), dtype=bool)
    load = np.zeros(_nslots(inp))
    profile = furnace_profile_kw(inp)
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
        load[slot:slot + inp.heat_slots] += profile
    return load


def cost_of_starts(inp: ScheduleInputs, starts: Sequence[datetime], ps: Sequence[int] | None = None) -> float:
    """Grid energy charge incl. base load and furnace profile, billed unit and PV self-use.

    Demand charges and export credits are excluded. Explicit or greedily assigned
    PS occupancy is validated; mould/demand limits are checked by ``check_plan``.
    """
    _validate(inp)
    if ps is not None and len(ps) != len(starts):
        raise ValueError("One power-supply index is required per start")
    furnace = _furnace_load(inp, starts, ps)
    pv = np.zeros(_nslots(inp)) if inp.pv_kw is None else np.asarray(inp.pv_kw)
    grid = np.maximum(0, np.asarray(inp.base_load_kw) + furnace - pv)
    return float(np.dot(grid, _rates(inp)) * inp.slot_minutes / 60 * _unit(inp))


def _matrices(inp: ScheduleInputs):
    slots, duration, supplies = _nslots(inp), inp.heat_slots, inp.power_supplies
    choices = slots - duration + 1
    profile = furnace_profile_kw(inp)
    rows, cols, weights = [], [], []
    for t in range(choices):
        rows.extend(range(t, t + duration))
        cols.extend([t] * duration)
        weights.extend(profile)
    occupancy = csc_matrix((np.ones(len(rows)), (rows, cols)), shape=(slots, choices))
    weighted = csc_matrix((np.asarray(weights, dtype=float), (rows, cols)), shape=(slots, choices))
    taps = csc_matrix((np.ones(choices), (np.arange(choices) + duration - 1, np.arange(choices))),
                      shape=(slots, choices))
    poured = tril(csc_matrix(np.ones((slots, slots))), format="csc") @ hstack([taps] * supplies, format="csc")
    started = tril(csc_matrix(np.ones((slots, slots))), format="csc") @ hstack(
        [csc_matrix((np.ones(choices), (np.arange(choices), np.arange(choices))), shape=(slots, choices))] * supplies,
        format="csc")
    return choices, occupancy, hstack([weighted] * supplies, format="csc"), poured, started


def _solve_reference(inp: ScheduleInputs, time_limit_s: float):
    """Tariff-blind MILP: minimise sum_t |starts by t - usual starts by t| (minutes)."""
    slots, duration, supplies = _nslots(inp), inp.heat_slots, inp.power_supplies
    if duration > slots or inp.n_heats > supplies * (slots // duration):
        return "infeasible", [], []
    choices, occupancy, active, poured, started = _matrices(inp)
    ny = supplies * choices
    preferred = sorted(min(max(_slot_of(inp, h), 0), choices - 1) for h in (inp.preferred_hours or ())[:inp.n_heats])
    while len(preferred) < inp.n_heats:
        preferred.append(preferred[-1] if preferred else 0)
    target = np.array([sum(p <= t for p in preferred) for t in range(slots)], dtype=float)
    base = np.asarray(inp.base_load_kw, dtype=float)
    zeros = csc_matrix((slots, slots))
    count = hstack([csc_matrix(np.ones((1, ny))), csc_matrix((1, slots))], format="csc")
    no_overlap = hstack([kron(eye(supplies), occupancy, format="csc"), csc_matrix((supplies * slots, slots))], format="csc")
    demand = hstack([active, zeros], format="csc")
    moulds = hstack([poured, zeros], format="csc")
    above = hstack([started, -eye(slots, format="csc")], format="csc")
    below = hstack([-started, -eye(slots, format="csc")], format="csc")
    matrix = vstack([count, no_overlap, demand, moulds, above, below], format="csc")
    ready = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots)
    lower = np.r_[inp.n_heats, np.full(supplies * slots + slots, -np.inf),
                  ready + inp.mould_rate_per_slot - inp.buffer_max, np.full(2 * slots, -np.inf)]
    upper = np.r_[inp.n_heats, np.ones(supplies * slots), inp.contract_demand_kva * inp.power_factor - base,
                  ready, target, -target]
    tie = np.tile(np.arange(choices, dtype=float), supplies) * 1e-6 / max(1, inp.n_heats * choices)
    objective = np.r_[tie, np.full(slots, float(inp.slot_minutes))]
    try:
        solution = milp(objective, integrality=np.r_[np.ones(ny), np.zeros(slots)],
                        bounds=Bounds(np.zeros(ny + slots), np.r_[np.ones(ny), np.full(slots, np.inf)]),
                        constraints=LinearConstraint(matrix, lower, upper),
                        options={"time_limit": time_limit_s, "mip_rel_gap": 0.0})
    except (ValueError, RuntimeError):
        return "error", [], []
    status = {0: "optimal", 1: "time_limit", 2: "infeasible"}.get(solution.status, "error")
    if solution.x is None or status not in ("optimal", "time_limit"):
        return status, [], []
    selected = np.flatnonzero(solution.x[:ny] > 0.5)
    ordered = sorted((int(index % choices), int(index // choices)) for index in selected)
    return status, [_datetime(inp, t) for t, _ in ordered], [f for _, f in ordered]


def reference_plan(inp: ScheduleInputs, time_limit_s: float = 5.0):
    """(status, starts, power supplies) of the tariff-blind feasible reference plan."""
    _validate(inp)
    if inp.n_heats == 0:
        return "optimal", [], []
    status, starts, ps = _solve_reference(inp, time_limit_s)
    if starts and check_plan(inp, starts):
        return "error", [], []
    return status, starts, ps


def _peak_kwh(inp: ScheduleInputs, starts) -> float | None:
    if not starts:
        return 0.0
    try:
        furnace = _furnace_load(inp, starts)
    except ValueError:
        return None
    peak = np.array([tod_band(inp.horizon_start_hour + k * inp.slot_minutes / 60, inp.tariff) == "peak"
                     for k in range(_nslots(inp))])
    return float(furnace[peak].sum() * inp.slot_minutes / 60)


def optimise(inp: ScheduleInputs, time_limit_s: float = 10.0) -> ScheduleResult:
    """Minimise furnace plus base-load grid energy cost (not demand charges).

    y[f,t] starts a heat; its mould is consumed at t+D-1. Readiness is measured
    before that slot starts, and floor stock after that slot's mould production.
    The furnace draws ``profile_kw`` over its D slots. Feasible time-limit
    incumbents are returned with status ``time_limit``. Undefined costs (no
    feasible plan or no feasible reference) are NaN; consumers must check status
    and sanitise non-finite values before strict JSON encoding.
    """
    began = perf_counter()
    _validate(inp)
    if not np.isfinite(time_limit_s) or time_limit_s <= 0:
        raise ValueError("time_limit_s must be positive")
    slots, duration, supplies = _nslots(inp), inp.heat_slots, inp.power_supplies
    configured = configured_starts(inp)
    configured_violations = check_plan(inp, configured)
    if inp.baseline_starts is not None:
        reference = [_normalise(inp, start) for start in inp.baseline_starts]
        reference_violations = check_plan(inp, reference) if len(reference) == inp.n_heats else [
            f"{len(reference)} reference heats for {inp.n_heats} required"]
        reference_status = "given"
    else:
        reference_status, reference, _ = reference_plan(inp, min(time_limit_s, 5.0))
        reference_violations = [] if reference_status in ("optimal", "time_limit") else [
            "No plan near the usual start hours satisfies the shift, mould, buffer and contract-demand limits"]
    reference_feasible = not reference_violations and len(reference) == inp.n_heats
    try:
        reference_cost = cost_of_starts(inp, reference) if len(reference) == inp.n_heats else float("nan")
    except ValueError:
        reference_cost = float("nan")

    def result(status, starts=(), ps=(), cost=float("nan"), binding=()):
        peak = lambda values: sum(tod_band(dt.hour + dt.minute / 60, inp.tariff) == "peak" for dt in values)
        saving = reference_cost - cost if reference_feasible else float("nan")
        return ScheduleResult(status, inp.slot_minutes, [dt.isoformat() for dt in starts], list(ps), cost,
                              [dt.isoformat() for dt in reference], reference_cost, saving,
                              max(0, peak(reference) - peak(starts)) if starts and reference_feasible else 0,
                              list(binding), (perf_counter() - began) * 1000,
                              reference_feasible=bool(reference_feasible), reference_status=reference_status,
                              reference_violations=list(reference_violations),
                              configured_starts=[dt.isoformat() for dt in configured],
                              configured_violations=list(configured_violations),
                              heat_slots=int(duration),
                              peak_furnace_kwh={"reference": _peak_kwh(inp, reference) if reference else None,
                                                "optimised": _peak_kwh(inp, starts) if starts else None},
                              explanation=(plan_explanation(inp, starts, reference, saving)
                                           if starts and reference_feasible and np.isfinite(saving) else {}))

    if inp.n_heats == 0:
        stock_end = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(1, slots + 1)
        over_demand = np.asarray(inp.base_load_kw) > inp.contract_demand_kva * inp.power_factor
        if over_demand.any() or (stock_end > inp.buffer_max).any():
            return result("infeasible")
        return result("optimal", cost=cost_of_starts(inp, []))
    if duration > slots or inp.n_heats > supplies * (slots // duration):
        return result("infeasible")
    choices, occupancy, active, poured, _ = _matrices(inp)
    ny = supplies * choices
    zeros = csc_matrix((slots, slots))
    base = np.asarray(inp.base_load_kw, dtype=float)
    pv = np.zeros(slots) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    count = hstack([csc_matrix(np.ones((1, ny))), csc_matrix((1, slots))], format="csc")
    no_overlap = hstack([kron(eye(supplies), occupancy, format="csc"),
                          csc_matrix((supplies * slots, slots))], format="csc")
    demand = hstack([active, zeros], format="csc")
    grid = hstack([active, -eye(slots, format="csc")], format="csc")
    moulds = hstack([poured, zeros], format="csc")
    matrix = vstack([count, no_overlap, demand, grid, moulds], format="csc")
    ready = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots)
    lower = np.r_[inp.n_heats, np.full(supplies * slots + slots * 2, -np.inf),
                  ready + inp.mould_rate_per_slot - inp.buffer_max]
    upper = np.r_[inp.n_heats, np.ones(supplies * slots),
                  inp.contract_demand_kva * inp.power_factor - base, pv - base, ready]
    tie = np.tile(np.arange(choices, dtype=float), supplies)
    tie *= TIE_BREAK_BUDGET_RS / max(1, inp.n_heats * choices)
    objective = np.r_[tie, _rates(inp) * inp.slot_minutes / 60 * _unit(inp)]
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
    load, cumulative = np.asarray(active @ y).ravel(), np.asarray(poured @ y).ravel()
    # Reject an invalid incumbent instead of exposing an infeasible plan.
    if (len(selected) != inp.n_heats or (kron(eye(supplies), occupancy) @ y > 1 + SLACK_TOLERANCE).any()
            or (cumulative > ready + SLACK_TOLERANCE).any()
            or (ready + inp.mould_rate_per_slot - cumulative > inp.buffer_max + SLACK_TOLERANCE).any()
            or (base + load > inp.contract_demand_kva * inp.power_factor + SLACK_TOLERANCE).any()):
        return result("error")
    ordered = sorted((int(index % choices), int(index // choices)) for index in selected)
    starts, ps = [_datetime(inp, t) for t, _ in ordered], [f for _, f in ordered]
    # Compact consecutive active slots before presenting constraints to operators.
    ranges = []
    masks = (
        ("Mould readiness limits starts", abs(ready - cumulative) < SLACK_TOLERANCE),
        ("Floor buffer full", abs(ready + inp.mould_rate_per_slot - cumulative - inp.buffer_max) < SLACK_TOLERANCE),
        ("Contract demand binding", abs(inp.contract_demand_kva * inp.power_factor - base - load) < SLACK_TOLERANCE),
    )
    for order, (label, mask) in enumerate(masks):
        edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
        for first, last in zip(edges[::2], edges[1::2]):
            start = _datetime(inp, int(first)).strftime("%H:%M")
            end = _datetime(inp, int(last)).strftime("%H:%M")
            ranges.append((int(first), order, f"{label} {start}–{end}"))
    binding = [text for _, _, text in sorted(ranges)[:6]]
    return result(status, starts, ps, cost_of_starts(inp, starts, ps), binding)


def _band_kwh(inp: ScheduleInputs, starts) -> dict:
    """Furnace kWh of a plan by tariff band name (slot start hour decides the band)."""
    furnace = _furnace_load(inp, starts)
    names = np.array([tod_band(inp.horizon_start_hour + k * inp.slot_minutes / 60, inp.tariff)
                      for k in range(_nslots(inp))])
    return {b: float(furnace[names == b].sum() * inp.slot_minutes / 60) for b in dict.fromkeys(names)}


def plan_explanation(inp: ScheduleInputs, starts, reference, saving_rs: float) -> dict:
    """Plain-language saving: starts moved out of peak and the napkin arithmetic.

    For kWh billing without PV the furnace saving is exactly
    sum over bands of (reference kWh - optimised kWh) x Rs/kWh x (multiplier - 1),
    because both plans deliver the same furnace kWh; base load is identical in
    both plans. Any remainder (PV self-use, kVAh/PF) is reported as "other".
    """
    starts = [_normalise(inp, s) for s in starts]
    reference = [_normalise(inp, s) for s in reference]
    in_peak = lambda values: sum(tod_band(dt.hour + dt.minute / 60, inp.tariff) == "peak" for dt in values)
    ref, opt = _band_kwh(inp, reference), _band_kwh(inp, starts)
    rate = inp.tariff.energy_rs_per_unit * _unit(inp)
    kwh_heat = float(furnace_profile_kw(inp).sum() * inp.slot_minutes / 60)
    terms, total = [], 0.0
    for band in dict.fromkeys([*ref, *opt]):
        moved = ref.get(band, 0.0) - opt.get(band, 0.0)
        multiplier = float(inp.tariff.multiplier_of(band) or 1.0)
        value = moved * rate * (multiplier - 1)
        total += value
        if abs(moved) > 1e-6 and multiplier != 1:
            terms.append({"band": band, "kwh_moved_out": moved, "multiplier": multiplier, "rs": value,
                          "text": f"{moved:,.1f} kWh out of {band} x Rs {rate:.2f} x {multiplier - 1:+.2f} = Rs {value:,.0f}"})
    peak_moved = ref.get("peak", 0.0) - opt.get("peak", 0.0)
    heats_moved = max(0, in_peak(reference) - in_peak(starts))
    premium = (inp.tariff.multiplier_of("peak") or 1.0) - 1
    starts_text = ("No heat start moves out of the peak" if heats_moved == 0 else
                   f"{heats_moved} heat start{'s' if heats_moved != 1 else ''} moved out of the peak")
    napkin = (f"{starts_text}; {peak_moved:,.0f} kWh of furnace energy leaves the peak band "
              f"({peak_moved / kwh_heat:.2f} heat-equivalents of {kwh_heat:,.1f} kWh) x Rs {rate:.2f} x {premium:.0%} "
              f"= Rs {peak_moved * rate * premium:,.0f}/day") if kwh_heat > 0 else ""
    return {"heats_moved_out_of_peak": heats_moved, "peak_starts": {"reference": in_peak(reference), "optimised": in_peak(starts)},
            "furnace_kwh_by_band": {"reference": ref, "optimised": opt},
            "peak_kwh_moved": peak_moved, "heat_equivalents_moved": peak_moved / kwh_heat if kwh_heat else None,
            "kwh_per_heat": kwh_heat, "rs_per_kwh": rate, "terms": terms,
            "band_terms_rs": total, "other_rs": float(saving_rs - total), "saving_rs": float(saving_rs),
            "napkin": napkin,
            "text": (napkin + ("; " + "; ".join(t["text"] for t in terms if t["band"] != "peak") if
                               any(t["band"] != "peak" for t in terms) else "")
                     + (f"; other effects Rs {saving_rs - total:,.0f}" if abs(saving_rs - total) >= 0.5 else "")
                     + ". Base load is the same in both plans.")}


def sensitivity(cfg: PlantConfig = DEFAULT, day: date = date(2026, 11, 30), *,
                cycles: Sequence[float] = (70, 75, 80), heats: Sequence[int] = (10, 11, 12, 13),
                stocks: Sequence[float] = (1, 2, 3, 4), proposed_bands: bool = True,
                base_load_kw: np.ndarray | None = None, time_limit_s: float = 10.0) -> dict:
    """Rs/day saving against the feasible tariff-blind reference, one input at a time.

    Rows: the default case; planning cycle 70/75/80 min; heat count 10-13 at the
    fixed mould supply and, for comparison, with supply matched to the count;
    opening mould stock; and the proposed TN peak bands (scenario, not ordered).
    An infeasible plan or reference has ``saving_rs_day`` None and a status.
    """
    def run(group, label, value, case_cfg=cfg, note="", **kw):
        try:
            inp = inputs_from_config(case_cfg, day, base_load_kw=base_load_kw, **kw)
        except ValueError as exc:
            return dict(group=group, label=label, value=value, status="invalid", feasible=False,
                        reference_feasible=False, saving_rs_day=None, note=str(exc))
        r = optimise(inp, time_limit_s)
        feasible = r.status in ("optimal", "time_limit")
        saving = float(r.saving_rs) if feasible and r.reference_feasible and np.isfinite(r.saving_rs) else None
        why = note
        if not feasible:
            why = (why + " " if why else "") + ("Infeasible: " + "; ".join(r.reference_violations or [])
                                                if r.reference_violations else "Infeasible under the shift, mould, buffer and contract-demand limits")
        return dict(group=group, label=label, value=value, status=r.status, feasible=feasible,
                    reference_feasible=bool(r.reference_feasible), saving_rs_day=saving,
                    heats_moved_out_of_peak=r.heats_moved_out_of_peak if saving is not None else None,
                    peak_kwh_moved=r.explanation.get("peak_kwh_moved") if r.explanation else None,
                    cycle_min=inp.heat_slots * inp.slot_minutes, n_heats=inp.n_heats,
                    mould_stock0=inp.mould_stock0, mould_sets_per_hour=inp.mould_rate_per_slot * 60 / inp.slot_minutes,
                    solve_ms=r.solve_ms, note=why.strip())

    rows = [run("default", "Default (p75 rounded up)", None)]
    rows += [run("cycle", f"Cycle {c:g} min", c, cycle_minutes=c) for c in cycles]
    rows += [run("heats", f"{n} heats, mould supply fixed", n, n_heats=n) for n in heats]
    rows += [run("heats_matched", f"{n} heats, mould supply matched to count", n, n_heats=n,
                 mould_sets_per_hour=None, note="Mould supply n/16 sets/h (changes with the count)") for n in heats]
    rows += [run("mould_stock", f"Opening mould stock {s:g}", s, mould_stock0=s) for s in stocks]
    if proposed_bands:
        rows.append(run("proposed_bands", "Proposed TN bands (peak 06-08, 17-24; not ordered)", None,
                        case_cfg=proposed_bands_config(cfg), note="Scenario: proposed, not ordered (The Hindu, 28 Nov 2026)"))
    return {"day": str(day), "rows": rows, "slot_minutes": cfg.scheduler.slot_minutes,
            "reference": REFERENCE_METHOD, "provenance": "modelled",
            "basis": ("Each row changes one input from the default next-day case and re-solves both the optimised plan "
                      "and its tariff-blind feasible reference. Saving = reference cost - optimised cost, energy charges "
                      "only (base load included in both).")}
