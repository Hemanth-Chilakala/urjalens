"""Deterministic Round-1 annual model; all outputs are modelled, not metered.

Profiles retain the original 15-minute discretisation and rounded load totals.
The Round-1 reproduction places heats with the hourly DP (one heat per hour).
Other scenarios (the TN default) place heats with the live MILP scheduler and its
measured ~70-minute heat cycle, so their ToD saving matches the Scheduler page.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime
from typing import Callable, Sequence

import numpy as np

from .config import DEFAULT, PlantConfig, Practices, round1_config
from .dp import schedule_heats_dp
from .tariff import demand_charge_rs, tod_band, tod_multiplier

# Round-1 reporting cases, absent from the config contract. Not plant defaults.
ROUND1_TOD_SENSITIVITY = ((0.95, 1.10), (0.90, 1.20), (0.80, 1.20))
STEPS_PER_HOUR = 4
STEPS = 24 * STEPS_PER_HOUR
# Keys of the Round-1 results.json evaluation blocks (the reproduction contract).
ROUND1_KEYS = ("annual_kwh", "annual_kvah", "energy_cost_rs", "demand_cost_rs", "total_cost_rs",
               "max_demand_kva", "peak_window_kwh_share", "sec_site_kwh_per_t_good", "scope1_t",
               "scope2_t", "co2_t_per_t_good", "good_castings_t", "kwh_by_load")
# Assumption (Round-1 method): an average cluster foundry uses about 2 GWh/yr.
SCALE_AVG_PLANT_GWH = 2.0
SCALE_PLANTS = 1000


def hourly_block(kw: float, start: float, end: float) -> np.ndarray:
    """A half-open constant-power block on the Round-1 15-minute grid."""
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    return np.where((hours >= start) & (hours < end), kw, 0.0)


def furnace_profile(heat_hours: Sequence[int], sec: float,
                    cfg: PlantConfig = DEFAULT) -> np.ndarray:
    """Deliver each heat's kWh, sequentially on the Round-1 single PS."""
    p = np.zeros(STEPS)
    cursor = 0
    if sec <= 0 or cfg.plant.furnace_power_kw <= 0:
        raise ValueError("Furnace SEC and rated power must be positive")
    for hour in sorted(heat_hours):
        remaining = sec * cfg.plant.tonnes_per_heat
        slot = max(int(hour * STEPS_PER_HOUR), cursor)
        if slot < 0:
            raise ValueError("Heat starts must be inside the day")
        while remaining > 1e-9:
            if slot >= STEPS:
                raise ValueError("Heat energy extends beyond the day")
            kw = min(cfg.plant.furnace_power_kw, remaining * STEPS_PER_HOUR)
            p[slot] += kw
            remaining -= kw / STEPS_PER_HOUR
            slot += 1
        cursor = slot
    return p


def build_day(practices: Practices, heat_hours: Sequence[int],
              cfg: PlantConfig = DEFAULT, production: bool = True) -> dict[str, np.ndarray]:
    """Load profiles for a representative production or non-production day."""
    loads = {}
    plant, fixed = cfg.plant, cfg.loads
    if production:
        loads["induction_furnace"] = furnace_profile(heat_hours, practices.furnace_sec_kwh_per_t, cfg)
        for name, (kw, start, end) in fixed.fixed.items():
            loads[name] = hourly_block(kw, start, end)
    leak = practices.compressor_leak_share
    if not 0 <= leak < 1:
        raise ValueError("Compressor leak share must lie in [0, 1)")
    leak_kw = fixed.compressor_prod_air_kw * leak / (1 - leak)
    comp = np.zeros(STEPS)
    if production:
        comp += hourly_block(fixed.compressor_prod_air_kw + leak_kw,
                             plant.shift_start_hour, plant.shift_end_hour)
    if practices.compressor_left_on_24h:
        comp[comp == 0] = leak_kw + fixed.compressor_unload_kw
    loads["compressors"] = comp
    cool = np.zeros(STEPS)
    if practices.cooling_runs_24h:
        cool[:] = practices.cooling_kw
    elif production:
        occupied = np.flatnonzero(loads["induction_furnace"] > 0)
        if len(occupied):
            end = min(STEPS, int(occupied[-1] + 1 + practices.cooling_after_run_h * STEPS_PER_HOUR))
            cool[occupied[0]:end] = practices.cooling_kw
    loads["cooling_water"] = cool
    night = np.full(STEPS, float(practices.night_lighting_kw))
    if production:
        night[(np.arange(STEPS) >= plant.shift_start_hour * STEPS_PER_HOUR)
              & (np.arange(STEPS) < plant.shift_end_hour * STEPS_PER_HOUR)] = 0
    loads["standby_lighting"] = night
    return loads


def bill_from_profiles(prod_kw: np.ndarray, idle_kw: np.ndarray, pf: float, cfg: PlantConfig) -> dict:
    """Annual bill for representative production and idle day profiles.

    Energy is billed per kWh or kVAh (kWh / PF) at band multipliers; demand on
    max(recorded MD, floor x contract demand) every month; the PF penalty applies
    when PF is below the tariff threshold. The kVAh branch keeps the Round-1
    operation order so the Round-1 figures reproduce bit-for-bit.
    """
    plant, tar = cfg.plant, cfg.tariff
    nd, ni = plant.production_days_per_year, plant.non_production_days_per_year
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    tod = np.array([tod_multiplier(h, tar) for h in hours])
    weighted = ((prod_kw * tod).sum() / STEPS_PER_HOUR * nd + (idle_kw * tod).sum() / STEPS_PER_HOUR * ni)
    if tar.billing_unit == "kVAh":
        energy_cost = weighted / pf * tar.energy_rs_per_unit
    else:
        energy_cost = weighted * tar.energy_rs_per_unit
    penalty = tar.pf_penalty_rs(float(energy_cost), pf)
    md = float(prod_kw.max() / pf)
    floor_cd = plant.contract_demand_kva if tar.demand_floor_share > 0 else None
    demand_cost = demand_charge_rs({month: md for month in range(12)}, tar, floor_cd)
    total = float(energy_cost + demand_cost) + penalty if penalty else float(energy_cost + demand_cost)
    return {"energy_cost_rs": float(energy_cost), "demand_cost_rs": demand_cost, "pf_penalty_rs": penalty,
            "total_cost_rs": total, "max_demand_kva": md, "billable_kva": tar.billable_kva(md, floor_cd)}


def evaluate(practices: Practices, heat_hours: Sequence[int], cfg: PlantConfig = DEFAULT) -> dict:
    """Annual kWh, bill (kWh or kVAh), demand, SEC and carbon from representative days."""
    plant, tar, pf = cfg.plant, cfg.tariff, practices.power_factor
    if not 0 < pf <= 1:
        raise ValueError("Power factor must lie in (0, 1]")
    prod = build_day(practices, heat_hours, cfg)
    idle = build_day(practices, heat_hours, cfg, production=False)
    prod_kw, idle_kw = sum(prod.values()), sum(idle.values())
    nd, ni = plant.production_days_per_year, plant.non_production_days_per_year
    annual_kwh = prod_kw.sum() / STEPS_PER_HOUR * nd + idle_kw.sum() / STEPS_PER_HOUR * ni
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    bill = bill_from_profiles(prod_kw, idle_kw, pf, cfg)
    peak = np.array([tod_band(h, tar) == "peak" for h in hours])
    good_t = plant.heats_per_day * plant.tonnes_per_heat * nd * plant.casting_yield
    scope2 = annual_kwh / 1000 * cfg.carbon.grid_ef_t_per_mwh
    scope1 = cfg.carbon.lpg_ladle_preheat_t_co2_per_day * nd
    return {
        "annual_kwh": float(annual_kwh), "annual_kvah": float(annual_kwh / pf),
        "energy_cost_rs": bill["energy_cost_rs"], "demand_cost_rs": bill["demand_cost_rs"],
        "total_cost_rs": bill["total_cost_rs"], "max_demand_kva": bill["max_demand_kva"],
        "peak_window_kwh_share": float(prod_kw[peak].sum() / prod_kw.sum()),
        "sec_site_kwh_per_t_good": float(annual_kwh / good_t),
        "scope1_t": scope1, "scope2_t": float(scope2),
        "co2_t_per_t_good": float((scope1 + scope2) / good_t), "good_castings_t": good_t,
        "kwh_by_load": {k: round(v.sum() / STEPS_PER_HOUR * nd
                                + idle.get(k, np.zeros(STEPS)).sum() / STEPS_PER_HOUR * ni)
                        for k, v in prod.items()},
        "pf_penalty_rs": bill["pf_penalty_rs"], "billable_kva": bill["billable_kva"],
        "_profile_prod": prod_kw, "_profile_idle": idle_kw,
    }


_PLAN_CACHE: dict = {}


def _milp_plans(cfg: PlantConfig, practices: Practices) -> dict:
    """Reference and optimised start hours from the live scheduler (cached).

    The plan depends on the band layout, not on a few per cent of multiplier or
    SEC, so Monte Carlo draws share plans: multipliers are rounded to 0.05 and
    SEC to 5 kWh/t in the cache key (each solve takes ~0.1-0.3 s).
    """
    from .scheduler import inputs_from_config, optimise   # scheduler imports this module

    t, s, p = cfg.tariff, cfg.scheduler, cfg.plant
    sec = round(practices.furnace_sec_kwh_per_t / 5) * 5
    key = (tuple((n, a, b, round(m * 20) / 20) for n, a, b, m in t.bands), t.billing_unit,
           p.heats_per_day, sec, p.tonnes_per_heat, s.moulds_initial_stock_heats,
           s.mould_buffer_max_heats, s.slot_minutes, s.cycle_quantile,
           p.shift_start_hour, p.shift_end_hour, p.contract_demand_kva)
    if key not in _PLAN_CACHE:
        inp = inputs_from_config(cfg, date(2026, 11, 30), kwh_per_heat=sec * p.tonnes_per_heat)
        result = optimise(inp)
        if result.status not in ("optimal", "time_limit") or not result.starts or len(result.baseline_starts) != p.heats_per_day:
            raise ValueError(f"Annual-model schedule unavailable ({result.status})")

        def hours(starts):
            return sorted(round(datetime.fromisoformat(x).hour + datetime.fromisoformat(x).minute / 60, 4) for x in starts)
        _PLAN_CACHE[key] = {"reference": hours(result.baseline_starts), "optimised": hours(result.starts)}
    return _PLAN_CACHE[key]


def baseline_heat_hours(cfg: PlantConfig) -> list[float]:
    """Before-UrjaLens heat start hours for the annual model.

    Round-1 ("dp_hourly"): the configured hours. Otherwise the scheduler's
    tariff-blind feasible reference plan nearest those hours, with the measured
    heat cycle, so the annual ToD saving uses the same counterfactual as the
    Scheduler page.
    """
    if cfg.scheduler.annual_plan == "dp_hourly":
        return list(cfg.loads.baseline_heat_start_hours)
    return list(_milp_plans(cfg, cfg.baseline)["reference"])


def _heat_hours(cfg: PlantConfig, practices: Practices) -> list:
    if cfg.scheduler.annual_plan != "dp_hourly":
        return list(_milp_plans(cfg, practices)["optimised"])
    return schedule_heats_dp(
        cfg.plant.heats_per_day,
        lambda h: practices.furnace_sec_kwh_per_t * cfg.plant.tonnes_per_heat * tod_multiplier(h, cfg.tariff),
        cfg.scheduler.moulds_initial_stock_heats, cfg.scheduler.mould_buffer_max_heats,
        cfg.plant.shift_start_hour, cfg.plant.shift_end_hour)


def measures(cfg: PlantConfig, after: Practices) -> list[tuple[str, Callable]]:
    """Six cumulative measures; callables map (Practices, hours) to a fresh pair."""
    def change(**kwargs):
        return lambda practices, hours: (replace(practices, **kwargs), list(hours))

    return [
        ("Switch off idle loads after shift", change(compressor_left_on_24h=after.compressor_left_on_24h,
                                                     night_lighting_kw=after.night_lighting_kw)),
        ("Compressed-air leak index + repair", change(compressor_leak_share=after.compressor_leak_share)),
        ("Cooling-pump interlock + VFD", change(cooling_runs_24h=after.cooling_runs_24h,
                                               cooling_kw=after.cooling_kw,
                                               cooling_after_run_h=after.cooling_after_run_h)),
        ("Furnace holding-time & lid alerts", change(furnace_sec_kwh_per_t=after.furnace_sec_kwh_per_t)),
        ("ToD-aware heat scheduling", lambda practices, hours: (practices, _heat_hours(cfg, practices))),
        ("Power-factor (APFC) tuning", change(power_factor=after.power_factor)),
    ]


def run_scenario(cfg: PlantConfig, after: Practices) -> dict:
    """Apply measures in adoption order, crediting only incremental savings."""
    practices, hours = cfg.baseline, baseline_heat_hours(cfg)
    baseline = previous = evaluate(practices, hours, cfg)
    steps = []
    for name, apply in measures(cfg, after):
        practices, hours = apply(practices, hours)
        result = evaluate(practices, hours, cfg)
        steps.append({"measure": name, "kwh_saved": previous["annual_kwh"] - result["annual_kwh"],
                      "rs_saved": previous["total_cost_rs"] - result["total_cost_rs"],
                      "t_co2_saved": previous["scope1_t"] + previous["scope2_t"]
                      - (result["scope1_t"] + result["scope2_t"])})
        previous = result
    return {"baseline": baseline, "final": previous, "steps": steps, "heat_hours": hours}


def _summary(baseline: dict, final: dict, cfg: PlantConfig) -> dict:
    saving = baseline["total_cost_rs"] - final["total_cost_rs"]
    net = saving - cfg.commercials.saas_rs_per_month * 12
    return {
        "kwh_saved": baseline["annual_kwh"] - final["annual_kwh"],
        "kwh_saved_pct": 1 - final["annual_kwh"] / baseline["annual_kwh"],
        "bill_saved_rs": saving, "bill_saved_pct": saving / baseline["total_cost_rs"],
        "t_co2_saved": baseline["scope1_t"] + baseline["scope2_t"] - (final["scope1_t"] + final["scope2_t"]),
        "net_saving_after_saas_rs": net,
        "payback_months_all_capex": ((cfg.commercials.kit_capex_rs + cfg.commercials.retrofit_capex_rs)
                                    / (net / 12)) if net > 0 else float("inf"),
        "payback_months_kit_only": cfg.commercials.kit_capex_rs / (net / 12) if net > 0 else float("inf"),
    }


def scenario_results(cfg: PlantConfig = DEFAULT) -> dict:
    """Base and conservative scenarios at ``cfg``'s tariff (the TN preset by default)."""
    scenario = run_scenario(cfg, cfg.urjalens)
    baseline, final = scenario["baseline"], scenario["final"]
    cons = run_scenario(cfg, cfg.conservative)
    conservative = _summary(baseline, cons["final"], cfg)
    conservative.pop("net_saving_after_saas_rs")
    conservative.pop("payback_months_kit_only")
    conservative["bill_saved_pct"] = 1 - cons["final"]["total_cost_rs"] / baseline["total_cost_rs"]
    conservative["measures"] = cons["steps"]
    return {"baseline": {k: v for k, v in baseline.items() if not k.startswith("_")},
            "urjalens": {k: v for k, v in final.items() if not k.startswith("_")},
            "baseline_heat_hours": baseline_heat_hours(cfg),
            "optimised_heat_hours": scenario["heat_hours"], "measures": scenario["steps"],
            "summary": _summary(baseline, final, cfg), "conservative": conservative}


def round1_results(cfg: PlantConfig = DEFAULT) -> dict:
    """Round-1 results.json structure, excluding the duplicate assumptions block.

    Always evaluated on the Round-1 illustrative tariff and 0.72 t/MWh grid EF
    (``config.round1_config``), whatever the live tariff is.
    """
    cfg = round1_config(cfg)
    result = scenario_results(cfg)
    for block in ("baseline", "urjalens"):
        result[block] = {k: result[block][k] for k in ROUND1_KEYS}
    sensitivity = []
    for solar, peak in ROUND1_TOD_SENSITIVITY:
        varied = cfg.with_tariff(solar_multiplier=solar, peak_multiplier=peak)
        s = run_scenario(varied, varied.urjalens)
        summary = _summary(s["baseline"], s["final"], varied)
        sensitivity.append({"solar_mult": solar, "peak_mult": peak,
                            "saving_rs": summary["bill_saved_rs"], "saving_pct": summary["bill_saved_pct"]})
    result["tod_sensitivity"] = sensitivity
    return result


def tn_results(cfg: PlantConfig = DEFAULT) -> dict:
    """The primary annual scenario on the live (TN HT) tariff and current grid EF."""
    result = scenario_results(cfg)
    result["tariff"] = cfg.tariff.name
    result["grid_ef_t_per_mwh"] = cfg.carbon.grid_ef_t_per_mwh
    result["notes"] = [
        "Same representative-day annual model as Round 1, re-rated on the TN HT tariff. Heats are placed by "
        "the live MILP scheduler with the measured ~70-minute heat cycle; the before-plan is its tariff-blind "
        "feasible reference, so the ToD saving matches the Scheduler page.",
        f"Demand billed on max(MD, {cfg.tariff.demand_floor_share:.0%} of {cfg.plant.contract_demand_kva:,.0f} kVA); "
        "MD reductions below the floor save nothing.",
        "kWh billing: APFC/PF tuning has no bill value while PF stays at or above "
        f"{cfg.tariff.pf_penalty_below:.2f}." if cfg.tariff.pf_penalty_below else "kWh billing.",
        "Both ToD peaks fall inside the two-shift day, so ToD scheduling is worth less than in Round 1.",
    ]
    return result


def scenario_row(key: str, label: str, results: dict, cfg: PlantConfig) -> dict:
    """One row of the Impact scenario table."""
    s = results["summary"]
    return {"key": key, "label": label, "bill_rs": results["baseline"]["total_cost_rs"],
            "bill_saved_rs": s["bill_saved_rs"], "bill_saved_pct": s["bill_saved_pct"],
            "kwh_saved": s["kwh_saved"], "kwh_saved_pct": s["kwh_saved_pct"], "t_co2_saved": s["t_co2_saved"],
            "payback_months": s["payback_months_all_capex"],
            "conservative_bill_saved_rs": results["conservative"]["bill_saved_rs"],
            "grid_ef_t_per_mwh": cfg.carbon.grid_ef_t_per_mwh, "tariff": cfg.tariff.name,
            "provenance": "modelled"}


def scale_up(results: dict, plants: int = SCALE_PLANTS, avg_plant_gwh: float = SCALE_AVG_PLANT_GWH,
             grid_ef_t_per_mwh: float | None = None) -> dict:
    """Round-1 scale-up method: N plants x an average cluster plant x the model's % saving.

    The modelled plant (about 5 GWh/yr) is larger than an average cluster
    foundry, so its percentage savings, not its absolute savings, are applied.
    """
    if not isinstance(plants, int) or plants < 0:
        raise ValueError("plants must be a non-negative integer")
    if not avg_plant_gwh >= 0:
        raise ValueError("avg_plant_gwh must be non-negative")
    base = results["baseline"]
    ef = grid_ef_t_per_mwh if grid_ef_t_per_mwh is not None else results.get("grid_ef_t_per_mwh", DEFAULT.carbon.grid_ef_t_per_mwh)
    rs_per_kwh = base["total_cost_rs"] / base["annual_kwh"]
    fleet_gwh = plants * avg_plant_gwh

    def block(key):
        s = results[key]
        kwh_pct = s["kwh_saved_pct"] if "kwh_saved_pct" in s else s["kwh_saved"] / base["annual_kwh"]
        gwh = fleet_gwh * kwh_pct
        rs_crore = fleet_gwh * 1e6 * rs_per_kwh * s["bill_saved_pct"] / 1e7
        return {"gwh_saved": gwh, "t_co2_saved": gwh * 1000 * ef, "rs_crore_saved": rs_crore,
                "kwh_saved_pct": kwh_pct, "bill_saved_pct": s["bill_saved_pct"]}

    return {"plants": plants, "avg_plant_gwh": avg_plant_gwh, "fleet_gwh": fleet_gwh,
            "rs_per_kwh": rs_per_kwh, "grid_ef_t_per_mwh": ef, "provenance": "modelled",
            "method": (f"{plants:,} plants x an average {avg_plant_gwh:g} GWh/yr cluster foundry (Round-1 method, "
                       f"assumption) x the model's % kWh and % bill saving; CO2 at {ef:.3f} t/MWh; "
                       f"bill value at the model's average Rs {rs_per_kwh:.2f}/kWh."),
            "base": block("summary"), "conservative": block("conservative")}
