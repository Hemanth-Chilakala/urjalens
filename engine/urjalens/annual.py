"""Deterministic Round-1 annual model; all outputs are modelled, not metered.

Profiles retain the original 15-minute discretisation and rounded load totals.
The hourly DP deliberately remains the annual-model reference scheduler.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Callable, Sequence

import numpy as np

from .config import DEFAULT, PlantConfig, Practices
from .dp import schedule_heats_dp
from .tariff import demand_charge_rs, tod_multiplier

# Round-1 reporting cases, absent from the config contract. Not plant defaults.
ROUND1_TOD_SENSITIVITY = ((0.95, 1.10), (0.90, 1.20), (0.80, 1.20))
STEPS_PER_HOUR = 4
STEPS = 24 * STEPS_PER_HOUR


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


def evaluate(practices: Practices, heat_hours: Sequence[int], cfg: PlantConfig = DEFAULT) -> dict:
    """Annual kWh, kVAh bill, demand, SEC and carbon from representative days."""
    plant, tar, pf = cfg.plant, cfg.tariff, practices.power_factor
    if not 0 < pf <= 1:
        raise ValueError("Power factor must lie in (0, 1]")
    prod = build_day(practices, heat_hours, cfg)
    idle = build_day(practices, heat_hours, cfg, production=False)
    prod_kw, idle_kw = sum(prod.values()), sum(idle.values())
    nd, ni = plant.production_days_per_year, plant.non_production_days_per_year
    annual_kwh = prod_kw.sum() / STEPS_PER_HOUR * nd + idle_kw.sum() / STEPS_PER_HOUR * ni
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    tod = np.array([tod_multiplier(h, tar) for h in hours])
    # Same operation order as Round 1; tariff.py supplies the ToD and demand rules.
    energy_cost = ((prod_kw * tod).sum() / STEPS_PER_HOUR * nd
                   + (idle_kw * tod).sum() / STEPS_PER_HOUR * ni) / pf * tar.energy_rs_per_kvah
    md = float(prod_kw.max() / pf)
    demand_cost = demand_charge_rs({month: md for month in range(12)}, tar)
    good_t = plant.heats_per_day * plant.tonnes_per_heat * nd * plant.casting_yield
    scope2 = annual_kwh / 1000 * cfg.carbon.grid_ef_t_per_mwh
    scope1 = cfg.carbon.lpg_ladle_preheat_t_co2_per_day * nd
    return {
        "annual_kwh": float(annual_kwh), "annual_kvah": float(annual_kwh / pf),
        "energy_cost_rs": float(energy_cost), "demand_cost_rs": demand_cost,
        "total_cost_rs": float(energy_cost + demand_cost), "max_demand_kva": md,
        "peak_window_kwh_share": float(prod_kw[(hours >= tar.peak_window[0])
                                                & (hours < tar.peak_window[1])].sum() / prod_kw.sum()),
        "sec_site_kwh_per_t_good": float(annual_kwh / good_t),
        "scope1_t": scope1, "scope2_t": float(scope2),
        "co2_t_per_t_good": float((scope1 + scope2) / good_t), "good_castings_t": good_t,
        "kwh_by_load": {k: round(v.sum() / STEPS_PER_HOUR * nd
                                + idle.get(k, np.zeros(STEPS)).sum() / STEPS_PER_HOUR * ni)
                        for k, v in prod.items()},
        "_profile_prod": prod_kw,
    }


def _heat_hours(cfg: PlantConfig, practices: Practices) -> list[int]:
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
    practices, hours = cfg.baseline, list(cfg.loads.baseline_heat_start_hours)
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


def round1_results(cfg: PlantConfig = DEFAULT) -> dict:
    """Round-1 results.json structure, excluding the duplicate assumptions block."""
    scenario = run_scenario(cfg, cfg.urjalens)
    baseline, final = scenario["baseline"], scenario["final"]
    cons = run_scenario(cfg, cfg.conservative)
    conservative = _summary(baseline, cons["final"], cfg)
    conservative.pop("net_saving_after_saas_rs")
    conservative.pop("payback_months_kit_only")
    conservative["bill_saved_pct"] = 1 - cons["final"]["total_cost_rs"] / baseline["total_cost_rs"]
    conservative["measures"] = cons["steps"]
    sensitivity = []
    for solar, peak in ROUND1_TOD_SENSITIVITY:
        varied = cfg.with_tariff(solar_multiplier=solar, peak_multiplier=peak)
        s = run_scenario(varied, varied.urjalens)
        summary = _summary(s["baseline"], s["final"], varied)
        sensitivity.append({"solar_mult": solar, "peak_mult": peak,
                            "saving_rs": summary["bill_saved_rs"], "saving_pct": summary["bill_saved_pct"]})
    return {"baseline": {k: v for k, v in baseline.items() if not k.startswith("_")},
            "urjalens": {k: v for k, v in final.items() if not k.startswith("_")},
            "baseline_heat_hours": list(cfg.loads.baseline_heat_start_hours),
            "optimised_heat_hours": scenario["heat_hours"], "measures": scenario["steps"],
            "summary": _summary(baseline, final, cfg), "conservative": conservative,
            "tod_sensitivity": sensitivity}


def scale_up(results: dict, plants: int = 1000) -> dict:
    """Linear replication at N identical plants; no claim of fleet diversity."""
    if not isinstance(plants, int) or plants < 0:
        raise ValueError("plants must be a non-negative integer")
    return {"plants": plants, "provenance": "modelled", **{
        name: {"gwh_saved": results[key]["kwh_saved"] * plants / 1e6,
               "t_co2_saved": results[key]["t_co2_saved"] * plants,
               "rs_crore_saved": results[key]["bill_saved_rs"] * plants / 1e7}
        for name, key in (("base", "summary"), ("conservative", "conservative"))}}
