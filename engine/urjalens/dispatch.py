"""Optional carbon-aware solar scheduling experiment on the existing heat-start MILP.

The default next-day plan (``scheduler.optimise``) is not changed. This module
re-uses the scheduler's decision variables, constraint matrices and per-slot
furnace profile (``scheduler._matrices``) and only swaps the objective on the
grid-import variables:

    g[t] >= base[t] + furnace[t] - pv[t],   g[t] >= 0
    tariff objective : sum_t rate[t] x billed-unit factor x g[t] x dt   (Rs)
    carbon objective : sum_t EF[t] x g[t] x dt                          (kg CO2)

so every plan delivers the same throughput (same heat count, same kWh per heat)
under the same shift, power-supply, mould-readiness, floor-buffer and
contract-demand limits. Solar generation only lowers imports in the slot where
it is produced: there is no battery, and surplus PV is neither paid nor credited
(no net metering, no avoided-emission credit).

Grid emission factors are an explicit, user-chosen scenario by hour-of-day
window. They are not measured hourly or marginal grid data. A second, optional
tariff scenario takes user-supplied Rs/kWh by window; nothing here asserts an
official tariff for any state.
"""

from __future__ import annotations

from dataclasses import dataclass
from time import perf_counter
from typing import Sequence

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import csc_matrix, eye, hstack, kron, vstack

from .config import GRID_EF_BY_FY
from .scheduler import (SLACK_TOLERANCE, ScheduleInputs, _datetime, _furnace_load, _matrices, _normalise,
                        _nslots, _rates, _unit, _validate, check_plan, cost_of_starts, furnace_profile_kw)

MAX_WINDOWS = 24
MAX_EF_T_PER_MWH = 2.0
MAX_RATE_RS_PER_KWH = 100.0
MAX_FRONTIER_POINTS = 4
# Start-time tie-break total, in objective units (Rs or kg), far below any reported digit.
TIE_BREAK_BUDGET = 1e-4
# Lexicographic second stage: the primary objective may move by at most this much.
LEX_REL_TOL = 1e-9
LEX_ABS_TOL = 1e-4

CEA_FY, (CEA_EF, CEA_SOURCE) = "FY2025-26", GRID_EF_BY_FY["FY2025-26"]

# Scenario presets. Only the flat preset carries a published number (the CEA annual
# weighted average); the shaped preset is an illustrative assumption to explore
# what an hourly signal would do. Neither is hourly grid data.
GRID_PRESETS = {
    "flat_cea": dict(
        name=f"Flat CEA {CEA_FY} average",
        windows=((0.0, 24.0, CEA_EF),),
        basis=(f"{CEA_SOURCE}, applied to every hour. With a flat factor the carbon objective can only "
               "lower emissions by using more of the on-site PV; it cannot reward clean grid hours."),
        kind="published annual average applied flat"),
    "illustrative_solar_dip": dict(
        name="Illustrative daytime dip (assumption)",
        windows=((0.0, 6.0, 0.74), (6.0, 10.0, 0.70), (10.0, 16.0, 0.58), (16.0, 18.0, 0.68),
                 (18.0, 24.0, 0.78)),
        basis=("Illustrative assumption only: lower factors 10-16 h (grid solar) and higher 18-24 h (evening "
               "thermal ramp). Not measured, not a forecast; replace with an hourly or marginal series you trust."),
        kind="illustrative assumption"),
}

ASSUMPTIONS = (
    "Grid emission factors are the explicit scenario shown (t CO2/MWh by hour window), not measured hourly or marginal data.",
    "Emissions are location-based Scope 2 on grid imports only: import kWh x scenario factor. On-site PV is counted at zero operational emissions.",
    "PV lowers imports only in the slot it is generated. Surplus PV is spilled: no battery, no export payment, no avoided-emission credit.",
    "PV generation is the modelled clear-sky-shaped profile for the plan day (renewables.pv_profile), not a weather forecast.",
    "PV is attributed to the base load first; 'furnace on PV' is the extra PV the furnace absorbs. Totals do not depend on this convention.",
    "Energy charges only (demand charges, PF compensation and electricity tax excluded), as in the default scheduler.",
    "The second tariff scenario uses only the rates you enter. It is not an official tariff of any state.",
    "Base load is the same static forecast in every plan, so differences come from heat timing alone.",
)
CONSTRAINTS = (
    "Same heat count and per-slot furnace profile (same kWh per heat) in every plan",
    "One heat at a time per power supply; every heat finishes inside the shift",
    "Moulds ready before each tap; floor buffer never exceeded",
    "Base + furnace demand below contract demand x assumed PF in every slot (PV not counted against the limit)",
)


@dataclass(frozen=True)
class GridScenario:
    name: str
    windows: tuple          # ((start_h, end_h, t CO2/MWh), ...) contiguous over 0-24 h
    basis: str = "User-supplied scenario factors"


@dataclass(frozen=True)
class TariffScenario:
    name: str
    windows: tuple          # ((start_h, end_h, Rs per billed unit), ...) contiguous over 0-24 h
    billing_unit: str = "kWh"   # "kWh" | "kVAh"


def check_windows(windows, what: str, upper: float) -> tuple:
    """Contiguous (start, end, value) windows from 0 to 24 h with 0 <= value <= upper."""
    try:
        items = tuple((float(a), float(b), float(v)) for a, b, v in windows)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{what}: each window needs start hour, end hour and value") from exc
    if not 1 <= len(items) <= MAX_WINDOWS:
        raise ValueError(f"{what}: 1 to {MAX_WINDOWS} windows are required")
    edge = 0.0
    for a, b, v in items:
        if not all(np.isfinite((a, b, v))):
            raise ValueError(f"{what}: values must be finite")
        if not np.isclose(a, edge) or b <= a:
            raise ValueError(f"{what}: windows must be contiguous and increasing from 0 to 24 h")
        if not 0 <= v <= upper:
            raise ValueError(f"{what}: each value must lie between 0 and {upper:g}")
        edge = b
    if not np.isclose(edge, 24.0):
        raise ValueError(f"{what}: windows must end at 24 h")
    return items


def grid_scenario(name: str, windows, basis: str = "User-supplied scenario factors") -> GridScenario:
    return GridScenario(str(name)[:80] or "Scenario", check_windows(windows, "Grid factors", MAX_EF_T_PER_MWH), basis)


def tariff_scenario(name: str, windows, billing_unit: str = "kWh") -> TariffScenario:
    if billing_unit not in ("kWh", "kVAh"):
        raise ValueError("billing_unit must be 'kWh' or 'kVAh'")
    return TariffScenario(str(name)[:80] or "User tariff",
                          check_windows(windows, "Tariff rates", MAX_RATE_RS_PER_KWH), billing_unit)


def per_slot(inp: ScheduleInputs, windows) -> np.ndarray:
    """Window value for each slot, chosen by the slot's start hour (as the ToD tariff is)."""
    out = np.empty(_nslots(inp))
    for k in range(len(out)):
        h = (inp.horizon_start_hour + k * inp.slot_minutes / 60) % 24
        out[k] = next((v for a, b, v in windows if a <= h + 1e-9 and h + 1e-9 < b), windows[-1][2])
    return out


def _weights(inp: ScheduleInputs, grid: GridScenario, state: TariffScenario | None) -> dict:
    """Objective weight per kWh of grid import in each slot."""
    w = {"tariff": _rates(inp) * _unit(inp), "carbon": per_slot(inp, grid.windows)}
    if state is not None:
        factor = 1 / inp.power_factor if state.billing_unit == "kVAh" else 1.0
        w["state_tariff"] = per_slot(inp, state.windows) * factor
    return w


def solve_weighted(inp: ScheduleInputs, weights: np.ndarray, *, caps: Sequence[tuple[np.ndarray, float]] = (),
                   time_limit_s: float = 3.0):
    """(status, starts, power supplies) minimising sum_t weights[t] x import[t] x dt.

    Same rows as ``scheduler.optimise``; ``caps`` adds sum_t w[t] x g[t] x dt <= bound
    rows (lexicographic stage 2 and the epsilon-constraint frontier).
    """
    _validate(inp)
    weights = np.asarray(weights, dtype=float)
    slots, duration, supplies = _nslots(inp), inp.heat_slots, inp.power_supplies
    if weights.shape != (slots,) or not np.isfinite(weights).all() or (weights < 0).any():
        raise ValueError("weights must be one finite non-negative value per slot")
    if inp.n_heats == 0:
        return ("optimal" if not check_plan(inp, []) else "infeasible"), [], []
    if duration > slots or inp.n_heats > supplies * (slots // duration):
        return "infeasible", [], []
    dt = inp.slot_minutes / 60
    choices, occupancy, active, poured, _ = _matrices(inp)
    ny = supplies * choices
    zeros = csc_matrix((slots, slots))
    base = np.asarray(inp.base_load_kw, dtype=float)
    pv = np.zeros(slots) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    rows = [hstack([csc_matrix(np.ones((1, ny))), csc_matrix((1, slots))], format="csc"),
            hstack([kron(eye(supplies), occupancy, format="csc"), csc_matrix((supplies * slots, slots))], format="csc"),
            hstack([active, zeros], format="csc"),
            hstack([active, -eye(slots, format="csc")], format="csc"),
            hstack([poured, zeros], format="csc")]
    ready = inp.mould_stock0 + inp.mould_rate_per_slot * np.arange(slots)
    lower = [np.r_[inp.n_heats, np.full(supplies * slots + slots * 2, -np.inf), ready + inp.mould_rate_per_slot - inp.buffer_max]]
    upper = [np.r_[inp.n_heats, np.ones(supplies * slots), inp.contract_demand_kva * inp.power_factor - base, pv - base, ready]]
    for w, bound in caps:
        rows.append(hstack([csc_matrix((1, ny)), csc_matrix(np.asarray(w, dtype=float)[None, :] * dt)], format="csc"))
        lower.append(np.array([-np.inf]))
        upper.append(np.array([float(bound)]))
    tie = np.tile(np.arange(choices, dtype=float), supplies) * TIE_BREAK_BUDGET / max(1, inp.n_heats * choices)
    try:
        solution = milp(np.r_[tie, weights * dt], integrality=np.r_[np.ones(ny), np.zeros(slots)],
                        bounds=Bounds(np.zeros(ny + slots), np.r_[np.ones(ny), np.full(slots, np.inf)]),
                        constraints=LinearConstraint(vstack(rows, format="csc"), np.concatenate(lower), np.concatenate(upper)),
                        options={"time_limit": time_limit_s, "mip_rel_gap": 0.0})
    except (ValueError, RuntimeError):
        return "error", [], []
    status = {0: "optimal", 1: "time_limit", 2: "infeasible"}.get(solution.status, "error")
    if solution.x is None or status not in ("optimal", "time_limit"):
        return status, [], []
    selected = np.flatnonzero(solution.x[:ny] > 0.5)
    ordered = sorted((int(i % choices), int(i // choices)) for i in selected)
    starts, ps = [_datetime(inp, t) for t, _ in ordered], [f for _, f in ordered]
    # Never expose an incumbent that breaks a constraint.
    if len(starts) != inp.n_heats or check_plan(inp, starts):
        return "error", [], []
    return status, starts, ps


def _value(inp: ScheduleInputs, weights: np.ndarray, starts, ps) -> float:
    """Exact sum_t weights[t] x max(0, base + furnace - pv)[t] x dt of a plan."""
    return float(np.dot(_imports(inp, starts, ps), weights) * inp.slot_minutes / 60)


def _imports(inp: ScheduleInputs, starts, ps) -> np.ndarray:
    furnace = _furnace_load(inp, starts, ps) if len(starts) else np.zeros(_nslots(inp))
    pv = np.zeros(_nslots(inp)) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    return np.maximum(0.0, np.asarray(inp.base_load_kw, dtype=float) + furnace - pv)


def lexicographic(inp: ScheduleInputs, primary: np.ndarray, secondary: np.ndarray, *, time_limit_s: float = 3.0):
    """Minimise ``primary``; among (numerically) equal plans minimise ``secondary``.

    Stage 2 caps the primary at its stage-1 optimum + max(1e-9 relative, 1e-4).
    Returns (status, starts, ps, stages) where stages counts solver runs.
    """
    status, starts, ps = solve_weighted(inp, primary, time_limit_s=time_limit_s)
    if status not in ("optimal", "time_limit") or not starts:
        return status, starts, ps, 1
    best = _value(inp, primary, starts, ps)
    cap = best + max(LEX_REL_TOL * abs(best), LEX_ABS_TOL)
    status2, starts2, ps2 = solve_weighted(inp, secondary, caps=[(primary, cap)], time_limit_s=time_limit_s)
    if status2 in ("optimal", "time_limit") and starts2 and _value(inp, primary, starts2, ps2) <= cap + SLACK_TOLERANCE:
        return (status if status == "time_limit" else status2), starts2, ps2, 2
    return status, starts, ps, 2


def evaluate(inp: ScheduleInputs, starts, ps, grid: GridScenario, state: TariffScenario | None = None) -> dict:
    """Throughput, energy balance, Rs and kg CO2 of one plan under the scenario."""
    starts = [_normalise(inp, s) for s in starts]
    slots, dt = _nslots(inp), inp.slot_minutes / 60
    ps = list(ps) if ps is not None and len(ps) == len(starts) else None
    furnace = _furnace_load(inp, starts, ps) if starts else np.zeros(slots)
    base = np.asarray(inp.base_load_kw, dtype=float)
    pv = np.zeros(slots) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    demand = base + furnace
    imports = np.maximum(0.0, demand - pv)
    self_use = np.minimum(pv, demand)
    weights = _weights(inp, grid, state)
    out = dict(
        heats=len(starts), starts=[s.isoformat() for s in starts], power_supply=ps,
        furnace_kwh=float(furnace.sum() * dt), base_kwh=float(base.sum() * dt), pv_kwh=float(pv.sum() * dt),
        pv_self_use_kwh=float(self_use.sum() * dt), pv_spilled_kwh=float((pv - self_use).sum() * dt),
        furnace_on_pv_kwh=float((self_use - np.minimum(pv, base)).sum() * dt),
        grid_import_kwh=float(imports.sum() * dt),
        energy_rs=float(cost_of_starts(inp, starts, ps)),
        carbon_kg=float(np.dot(imports, weights["carbon"]) * dt),
        peak_import_kw=float(imports.max()) if slots else 0.0,
        violations=check_plan(inp, starts))
    out["import_ef_t_per_mwh"] = out["carbon_kg"] / out["grid_import_kwh"] if out["grid_import_kwh"] > 0 else None
    out["pv_self_use_share"] = out["pv_self_use_kwh"] / out["pv_kwh"] if out["pv_kwh"] > 0 else None
    out["state_energy_rs"] = float(np.dot(imports, weights["state_tariff"]) * dt) if state is not None else None
    return out


def _plan(key, label, objective, status, starts, ps, inp, grid, state, solves):
    row = dict(key=key, label=label, objective=objective, status=status, solver_runs=solves,
               feasible=status in ("optimal", "time_limit") and len(starts) == inp.n_heats)
    if row["feasible"]:
        row.update(evaluate(inp, starts, ps, grid, state))
    return row


def experiment(inp: ScheduleInputs, grid: GridScenario, state: TariffScenario | None = None, *,
               frontier_points: int = 3, default_plan: tuple | None = None, time_limit_s: float = 3.0) -> dict:
    """Tariff vs grid-carbon plans at the same throughput, a cost/carbon frontier and
    (optionally) a plan for the user tariff scenario.

    ``default_plan`` = (starts, power supplies) of an existing plan (e.g. the
    default next-day plan) to price under the same scenario without re-solving.
    Plans: ``tariff`` (min Rs, then min kg), ``carbon`` (min kg, then min Rs),
    ``state_tariff`` (min user Rs, then min kg). Frontier: min Rs subject to
    kg <= cap for caps evenly between the carbon and tariff plans' emissions.
    """
    began = perf_counter()
    _validate(inp)
    if not isinstance(frontier_points, (int, np.integer)) or not 0 <= frontier_points <= MAX_FRONTIER_POINTS:
        raise ValueError(f"frontier_points must be an integer from 0 to {MAX_FRONTIER_POINTS}")
    w = _weights(inp, grid, state)
    plans = []
    s, st, ps, n = lexicographic(inp, w["tariff"], w["carbon"], time_limit_s=time_limit_s)
    plans.append(_plan("tariff", "Tariff objective", "Minimise energy charge (configured tariff), then CO2",
                       s, st, ps, inp, grid, state, n))
    s, st, ps, n = lexicographic(inp, w["carbon"], w["tariff"], time_limit_s=time_limit_s)
    plans.append(_plan("carbon", "Grid-carbon objective", "Minimise scenario grid CO2, then energy charge",
                       s, st, ps, inp, grid, state, n))
    if state is not None:
        s, st, ps, n = lexicographic(inp, w["state_tariff"], w["carbon"], time_limit_s=time_limit_s)
        plans.append(_plan("state_tariff", f"User tariff: {state.name}", "Minimise energy charge (user tariff), then CO2",
                           s, st, ps, inp, grid, state, n))
    if default_plan is not None and len(default_plan[0]) == inp.n_heats:
        row = dict(key="default", label="Default next-day plan", objective="Unchanged default plan, priced here",
                   status="given", solver_runs=0, feasible=True)
        row.update(evaluate(inp, default_plan[0], default_plan[1], grid, state))
        row["feasible"] = not row["violations"]
        plans.append(row)
    by = {p["key"]: p for p in plans}
    tariff, carbon = by["tariff"], by["carbon"]
    frontier, comparison = [], None
    if tariff["feasible"] and carbon["feasible"]:
        span = tariff["carbon_kg"] - carbon["carbon_kg"]
        points = [dict(share=0.0, cap_kg=None, status=tariff["status"], energy_rs=tariff["energy_rs"],
                       carbon_kg=tariff["carbon_kg"], starts=tariff["starts"], source="tariff")]
        if span > 0.5:
            for i in range(1, frontier_points + 1):
                share = i / (frontier_points + 1)
                cap = tariff["carbon_kg"] - share * span
                fs, fst, fps = solve_weighted(inp, w["tariff"], caps=[(w["carbon"], cap)], time_limit_s=time_limit_s)
                if fs in ("optimal", "time_limit") and fst:
                    e = evaluate(inp, fst, fps, grid, state)
                    points.append(dict(share=share, cap_kg=cap, status=fs, energy_rs=e["energy_rs"],
                                       carbon_kg=e["carbon_kg"], starts=e["starts"], source="frontier"))
                else:
                    points.append(dict(share=share, cap_kg=cap, status=fs, energy_rs=None, carbon_kg=None,
                                       starts=[], source="frontier"))
        points.append(dict(share=1.0, cap_kg=None, status=carbon["status"], energy_rs=carbon["energy_rs"],
                           carbon_kg=carbon["carbon_kg"], starts=carbon["starts"], source="carbon"))
        frontier = points
        saved = tariff["carbon_kg"] - carbon["carbon_kg"]
        extra = carbon["energy_rs"] - tariff["energy_rs"]
        comparison = dict(
            carbon_saved_kg=saved, extra_energy_rs=extra,
            grid_import_change_kwh=carbon["grid_import_kwh"] - tariff["grid_import_kwh"],
            furnace_on_pv_change_kwh=carbon["furnace_on_pv_kwh"] - tariff["furnace_on_pv_kwh"],
            rs_per_t_co2=(extra / (saved / 1000)) if saved > 0.5 else None,
            same_throughput=all(p["heats"] == inp.n_heats and abs(p["furnace_kwh"] - tariff["furnace_kwh"]) < 1e-6
                                for p in plans if p["feasible"]),
            text=_comparison_text(saved, extra))
    return dict(
        day=str(inp.day), n_heats=inp.n_heats, slot_minutes=inp.slot_minutes, heat_slots=inp.heat_slots,
        kwh_per_heat=float(furnace_profile_kw(inp).sum() * inp.slot_minutes / 60),
        grid=dict(name=grid.name, basis=grid.basis,
                  windows=[dict(start_hour=a, end_hour=b, t_co2_per_mwh=v) for a, b, v in grid.windows]),
        state_tariff=(dict(name=state.name, billing_unit=state.billing_unit, user_supplied=True,
                           windows=[dict(start_hour=a, end_hour=b, rs_per_unit=v) for a, b, v in state.windows])
                      if state is not None else None),
        tariff_name=inp.tariff.name, plans=plans, frontier=frontier, comparison=comparison,
        series=_series(inp, plans, w["carbon"]), assumptions=list(ASSUMPTIONS), constraints=list(CONSTRAINTS),
        solve_ms=(perf_counter() - began) * 1000, provenance="modelled")


def _comparison_text(saved: float, extra: float) -> str:
    if saved <= 0.5:
        return ("The grid-carbon objective finds no lower-emission plan than the tariff plan under this scenario "
                "(same throughput and limits).")
    cost = (f"costs Rs {extra:,.0f}/day more" if extra > 0.5 else
            f"saves Rs {-extra:,.0f}/day as well" if extra < -0.5 else "costs the same")
    return f"The grid-carbon plan avoids {saved:,.0f} kg CO2/day and {cost} than the tariff plan, at the same throughput."


def _series(inp: ScheduleInputs, plans, ef) -> list[dict]:
    """Per-slot kW for the chart: base, PV, scenario EF, and furnace/import of each feasible plan."""
    slots = _nslots(inp)
    pv = np.zeros(slots) if inp.pv_kw is None else np.asarray(inp.pv_kw, dtype=float)
    base = np.asarray(inp.base_load_kw, dtype=float)
    cols = {}
    for p in plans:
        if p["feasible"]:
            furnace = _furnace_load(inp, p["starts"], p.get("power_supply"))
            cols[p["key"]] = (furnace, np.maximum(0.0, base + furnace - pv))
    rows = []
    for k in range(slots):
        row = dict(ts=_datetime(inp, k).isoformat(), base_kw=float(base[k]), pv_kw=float(pv[k]),
                   ef_t_per_mwh=float(ef[k]))
        for key, (furnace, imports) in cols.items():
            row[f"furnace_{key}_kw"] = float(furnace[k])
            row[f"import_{key}_kw"] = float(imports[k])
        rows.append(row)
    return rows


def presets() -> dict:
    return {key: dict(value, windows=[dict(start_hour=a, end_hour=b, t_co2_per_mwh=v) for a, b, v in value["windows"]])
            for key, value in GRID_PRESETS.items()}
