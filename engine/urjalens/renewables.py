"""Illustrative PV, green-power, fuel-switch and idle-cooling planning models."""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig
from .tariff import rate_rs_per_kvah

# Assumptions: seeded daily weather multipliers, uniform [0.75, 1.25], mean 1
# within each calendar year; illustrative variability, not a weather dataset.
CLOUD_SEED = 731
CLOUD_RANGE = (0.75, 1.25)
# Assumptions: operating emissions only for contracted green electricity / PV;
# excludes lifecycle emissions and requires credible renewable attribution.
GREEN_EF_T_PER_MWH = 0.0
# Assumption: use post-retrofit PF to express kVA contract demand as kW for GEOA.
# This is a screening proxy; eligibility must use the DISCOM's sanctioned kW.
# Source for threshold: Green Energy Open Access Rules 2022, Ministry of Power:
# https://www.pib.gov.in/Pressreleaseshare.aspx?PRID=1842737
ANNUAL_HOURS = 365 * 24  # Assumption: a 365-day economic reporting year.


def _step_h(index: pd.DatetimeIndex) -> float:
    if not isinstance(index, pd.DatetimeIndex) or len(index) < 2:
        raise ValueError("at least two timestamps on a DatetimeIndex are required")
    delta = np.diff(index.as_unit("ns").asi8)
    if delta[0] <= 0 or not np.all(delta == delta[0]):
        raise ValueError("timestamps must be unique, sorted and regularly spaced")
    step = float(delta[0] / 3.6e12)
    if step > 24:
        raise ValueError("profile interval must be at most one day")
    return step


def _nonnegative(value: float, name: str) -> float:
    value = float(value)
    if not np.isfinite(value) or value < 0:
        raise ValueError(f"{name} must be finite and nonnegative")
    return value


def pv_profile(index: pd.DatetimeIndex, kwp: float, cfg: PlantConfig = DEFAULT) -> pd.Series:
    """Mean kW per left-labelled block, normalised to the configured annual yield.

    Integrates a daylight sine over each block, applies monthly weights and a
    deterministic daily cloud factor (seed + calendar year, arithmetic mean 1).
    The full-calendar-year integral per kWp equals the configured yield, including
    leap years. A subset uses that year's normalisation, never its own sample.
    This is an illustrative shape, not a PV engineering or weather forecast.
    """
    kwp = _nonnegative(kwp, "kwp")
    if len(index) == 0:
        return pd.Series([], index=index, name="pv_kw", dtype=float)
    step = _step_h(index) if len(index) > 1 else 1 / 60
    s = cfg.solar
    if not 0 <= s.sunrise_h < s.sunset_h <= 24:
        raise ValueError("sunrise/sunset must lie within a day in increasing order")
    weights = np.asarray(s.monthly_shape, dtype=float)
    if len(weights) != 12 or not np.isfinite(weights).all() or (weights <= 0).any():
        raise ValueError("monthly_shape must have twelve positive weights")
    hour = index.hour + index.minute / 60 + index.second / 3600
    # Require blocks within one local day so monthly/day weights are unambiguous.
    if (hour + step > 24 + 1e-8).any():
        raise ValueError("PV blocks must not cross local midnight")
    daylight = s.sunset_h - s.sunrise_h
    a = np.clip(hour - s.sunrise_h, 0, daylight)
    b = np.clip(hour + step - s.sunrise_h, 0, daylight)
    integral = daylight / np.pi * (np.cos(np.pi * a / daylight) - np.cos(np.pi * b / daylight))
    result = np.zeros(len(index))
    for year in np.unique(index.year):
        dates = pd.date_range(f"{year}-01-01", f"{year + 1}-01-01", inclusive="left", freq="D")
        clouds = np.random.default_rng(CLOUD_SEED + int(year)).uniform(*CLOUD_RANGE, len(dates))
        clouds /= clouds.mean()
        factors = clouds * weights[dates.month - 1]
        annual_integral = factors.sum() * 2 * daylight / np.pi
        mask = index.year == year
        result[mask] = (np.asarray(integral)[mask] / step * factors[index.day_of_year[mask] - 1]
                        * s.specific_yield_kwh_per_kwp_yr / annual_integral * kwp)
    return pd.Series(result, index=index, name="pv_kw")


def solar_sweep(load_kw: pd.Series, cfg: PlantConfig = DEFAULT,
                kwp_values: Sequence[float] | None = None, power_factor: float = 0.985) -> dict:
    """Annualise >=7 days of regular load; maximise PV NPV within the roof limit.

    Each year's degraded generation is re-split into self-consumption and export.
    Self-use is valued at timestamp ToD Rs/kVAh / PF; no demand-charge saving is
    assumed. O&M is constant, with no inflation, tax, financing or inverter swap.
    Export is valued financially, but avoided CO2 is claimed only on self-use.
    """
    step = _step_h(load_kw.index)
    if len(load_kw) * step < 7 * 24:
        raise ValueError("solar sizing needs at least seven days of load")
    if not 0 < power_factor <= 1:
        raise ValueError("power_factor must be in (0, 1]")
    load = load_kw.to_numpy(float)
    if not np.isfinite(load).all() or (load < 0).any():
        raise ValueError("load must be finite and nonnegative")
    s = cfg.solar
    if s.m2_per_kwp <= 0 or s.life_years < 1 or s.discount_rate <= -1 or not 0 <= s.degradation_per_yr < 1:
        raise ValueError("invalid solar financial or roof parameters")
    limit = _nonnegative(s.roof_area_m2 / s.m2_per_kwp, "roof_limit_kwp")
    # Assumption: 20 equal roof-size steps are sufficient for prototype screening.
    sizes = np.linspace(0, limit, 21) if kwp_values is None else np.asarray(list(kwp_values), float)
    if not len(sizes) or not np.isfinite(sizes).all() or (sizes < 0).any():
        raise ValueError("kwp_values must be nonempty, finite and nonnegative")
    sizes = np.unique(np.r_[0, sizes[sizes <= limit]])
    factor = ANNUAL_HOURS / (len(load) * step)
    unit = pv_profile(load_kw.index, 1, cfg).to_numpy()
    rates = rate_rs_per_kvah(load_kw.index, cfg.tariff) / power_factor
    rows = []
    for kwp in sizes:
        capex = float(kwp * s.capex_rs_per_kwp)
        om = kwp * s.om_rs_per_kwp_yr
        npv = -capex
        first = None
        for year in range(1, s.life_years + 1):
            pv = unit * kwp * (1 - s.degradation_per_yr) ** (year - 1)
            self_use = np.minimum(load, pv)
            exports = pv - self_use
            saving = float((self_use * rates + exports * s.export_rs_per_kwh).sum() * step * factor - om)
            npv += saving / (1 + s.discount_rate) ** year
            if year == 1:
                first = (float(pv.sum() * step * factor), float(self_use.sum() * step * factor),
                         float(exports.sum() * step * factor), saving)
        gen, used, exported, saving = first
        rows.append({"kwp": float(kwp), "gen_kwh": gen, "self_kwh": used,
                     "export_kwh": exported, "self_share": used / gen if gen else 0.0,
                     "saving_rs_yr": saving, "capex_rs": capex,
                     "payback_yr": capex / saving if saving > 0 else None,
                     "npv_rs": float(npv), "t_co2_yr": used * (cfg.carbon.grid_ef_t_per_mwh - GREEN_EF_T_PER_MWH) / 1000})
    recommended = max(rows, key=lambda r: r["npv_rs"])
    return {"rows": rows, "recommended_kwp": recommended["kwp"], "roof_limit_kwp": limit,
            "annualisation_factor": factor, "provenance": "modelled", "assumptions": [
                f"Observed {len(load) * step / 24:g} days repeated to 365 days; factor {factor:.6g}. Seasonal and production-day representativeness are not guaranteed.",
                "Annual calendar yield normalised; monthly weights and seeded mean-one daily cloudiness are illustrative, not measured weather.",
                f"Constant PF {power_factor:g}; self-use valued at timestamp ToD/PF. Demand-charge savings excluded.",
                "Generation degrades annually; self/export split recomputed. Constant O&M; no inflation, tax, financing or replacement costs.",
                "Avoided CO2 covers self-use only with zero operational PV EF; lifecycle emissions excluded."]}


def _grid_rate(cfg: PlantConfig) -> float:
    # Assumption: flat daily kWh distribution when no measured average is supplied.
    index = pd.date_range("2025-01-01", periods=24, freq="h")
    return float(rate_rs_per_kvah(index, cfg.tariff).mean() / cfg.urjalens.power_factor)


def _solar_lcoe(cfg: PlantConfig) -> float:
    """Discounted PV cost / discounted generation, from configured PV economics."""
    s = cfg.solar
    if s.life_years < 1 or s.discount_rate <= -1 or s.specific_yield_kwh_per_kwp_yr <= 0 or not 0 <= s.degradation_per_yr < 1:
        raise ValueError("positive solar lifetime/yield and valid discount/degradation required")
    years = np.arange(1, s.life_years + 1)
    discount = (1 + s.discount_rate) ** -years.astype(float)
    generation = s.specific_yield_kwh_per_kwp_yr * (1 - s.degradation_per_yr) ** (years - 1)
    return float((s.capex_rs_per_kwp + s.om_rs_per_kwp_yr * discount.sum()) / np.dot(generation, discount))


def open_access(annual_kwh: float, contract_demand_kva: float,
                cfg: PlantConfig = DEFAULT, avg_grid_rs_per_kwh: float | None = None) -> dict:
    """GEOA screening: 2022 Rules lowered eligibility to 100 kW, not 100 kVA.

    The prototype API requests a numeric kVA-versus-kW threshold check. Also
    expose kVA*PF as a kW proxy; verify sanctioned kW and actual DISCOM eligibility.
    """
    energy = _nonnegative(annual_kwh, "annual_kwh")
    cd = _nonnegative(contract_demand_kva, "contract_demand_kva")
    grid = _grid_rate(cfg) if avg_grid_rs_per_kwh is None else _nonnegative(avg_grid_rs_per_kwh, "avg_grid_rs_per_kwh")
    cd_kw = cd * cfg.urjalens.power_factor
    # Contract requests a numeric kVA-versus-kW threshold screen. Preserve it,
    # but expose the unit mismatch and the more physical PF-converted proxy.
    eligible = cd >= cfg.solar.open_access_min_cd_kw
    delta = energy * (grid - cfg.solar.open_access_landed_rs_per_kwh)
    return {"eligible": eligible, "contract_demand_kw_proxy": cd_kw,
            "eligible_using_kw_proxy": cd_kw >= cfg.solar.open_access_min_cd_kw,
            "threshold_kw": cfg.solar.open_access_min_cd_kw,
            "grid_rs_per_kwh": grid, "landed_rs_per_kwh": cfg.solar.open_access_landed_rs_per_kwh,
            "annual_saving_rs": delta if eligible else 0.0,
            "annual_delta_rs": -delta if eligible else 0.0,
            "potential_saving_rs": delta,
            "t_co2_avoided_yr": energy * (cfg.carbon.grid_ef_t_per_mwh - GREEN_EF_T_PER_MWH) / 1000 if eligible else 0.0,
            "provenance": "modelled", "assumptions": [
                "Green Energy Open Access Rules 2022 reduced the threshold to 100 kW; this is screening, not an approval.",
                f"Prototype eligibility compares supplied kVA numerically to the kW threshold per API contract; kW proxy at PF {cfg.urjalens.power_factor:g} is also reported. Confirm sanctioned/contracted kW with DISCOM.",
                "Without a supplied grid average, flat 24-hour kWh weighting at configured ToD/PF is assumed.",
                "Configured landed price assumed inclusive of charges; demand charges unchanged. Green electricity zero operating EF, subject to credible renewable attribution."]}


def fuel_switch(annual_liquid_t: float, cfg: PlantConfig = DEFAULT,
                induction_kwh_per_t: float | None = None, solar_share: float = 0.0) -> dict:
    """Compare operating energy/carbon; negative savings are deliberately retained.

    Cupola EF = coke_ratio*coke_EF + blower_kWh*grid_EF/1000.
    Induction wins on the current grid below
    coke_ratio*coke_EF*1000/(induction_kWh - blower_kWh) t CO2/MWh.
    No capital, metallurgy, yield or precursor differences are claimed.
    """
    tonnes = _nonnegative(annual_liquid_t, "annual_liquid_t")
    sec = cfg.urjalens.furnace_sec_kwh_per_t if induction_kwh_per_t is None else _nonnegative(induction_kwh_per_t, "induction_kwh_per_t")
    if not 0 <= solar_share <= 1:
        raise ValueError("solar_share must be in [0, 1]")
    f, ef, days = cfg.fuel_switch, cfg.carbon.grid_ef_t_per_mwh, cfg.plant.production_days_per_year
    grid_rate = _grid_rate(cfg)
    lpg_cost = f.lpg_kg_per_day * days * f.lpg_rs_per_kg
    lpg_co2 = f.lpg_kg_per_day / 1000 * days * f.lpg_t_co2_per_t
    electric_kwh = f.electric_ladle_kwh_per_day * days
    grid_co2 = electric_kwh * ef / 1000
    green_cost = electric_kwh * cfg.solar.open_access_landed_rs_per_kwh
    solar_lcoe = _solar_lcoe(cfg)
    mixed_rate = (1 - solar_share) * grid_rate + solar_share * solar_lcoe
    mixed_ef = (1 - solar_share) * ef + solar_share * GREEN_EF_T_PER_MWH
    ladle = {"lpg_cost_rs_yr": lpg_cost, "lpg_t_co2_yr": lpg_co2,
             "electric_kwh_yr": electric_kwh,
             "grid": {"cost_rs_yr": electric_kwh * grid_rate, "t_co2_yr": grid_co2,
                      "saving_rs_yr": lpg_cost - electric_kwh * grid_rate, "t_co2_saved_yr": lpg_co2 - grid_co2},
             "solar_mix": {"solar_share": solar_share, "solar_lcoe_rs_per_kwh": solar_lcoe,
                           "cost_rs_yr": electric_kwh * mixed_rate,
                           "saving_rs_yr": lpg_cost - electric_kwh * mixed_rate,
                           "t_co2_yr": electric_kwh * mixed_ef / 1000,
                           "t_co2_saved_yr": lpg_co2 - electric_kwh * mixed_ef / 1000},
             "green_open_access": {"cost_rs_yr": green_cost, "t_co2_yr": electric_kwh * GREEN_EF_T_PER_MWH / 1000,
                                   "saving_rs_yr": lpg_cost - green_cost, "t_co2_saved_yr": lpg_co2 - electric_kwh * GREEN_EF_T_PER_MWH / 1000}}
    coke = f.cupola_coke_ratio * f.coke_t_co2_per_t
    cupola = coke + f.cupola_blower_kwh_per_t * ef / 1000
    induction = sec * ef / 1000
    denominator = sec - f.cupola_blower_kwh_per_t
    # None means induction already wins at every nonnegative grid EF (coke > 0).
    break_even = coke * 1000 / denominator if denominator > 0 else None
    lower = induction < cupola
    verdict = ("Induction on the current grid is lower-carbon than the cupola under these assumptions."
               if lower else "Induction on the current grid is not lower-carbon than the cupola under these assumptions.")
    melting = {"cupola_t_co2_per_t": cupola, "induction_grid_t_co2_per_t": induction,
               "induction_solar_mix_t_co2_per_t": sec * mixed_ef / 1000,
               "induction_green_t_co2_per_t": sec * GREEN_EF_T_PER_MWH / 1000,
               "solar_share": solar_share, "break_even_grid_ef": break_even,
               "break_even_grid_ef_unit": "t CO2/MWh", "verdict": verdict,
               "annual_t_co2_saved_grid": (cupola - induction) * tonnes,
               "cupola_cost_rs_per_t": f.cupola_coke_ratio * f.coke_rs_per_t + f.cupola_blower_kwh_per_t * grid_rate,
               "induction_grid_cost_rs_per_t": sec * grid_rate,
               "induction_solar_mix_cost_rs_per_t": sec * mixed_rate,
               "induction_green_cost_rs_per_t": sec * cfg.solar.open_access_landed_rs_per_kwh}
    return {"ladle_preheat": ladle, "cupola_vs_induction": melting, "provenance": "modelled",
            "assumptions": ["Operating emissions only; solar and green power zero operating EF, not zero lifecycle carbon.",
                            "Solar cost is discounted PV capex + O&M divided by discounted degraded generation using configured PV economics; excludes tax, finance and replacements. Assumed solar share must be achievable; no storage or dispatch is modelled.",
                            "Flat daily kWh weighting at ToD/PF for electric cost; electric preheat timing must be measured.",
                            "LPG kg/day uses FuelSwitch, whose rounded EF total differs slightly from Carbon's daily Scope-1 input.",
                            "Melting comparison is per liquid tonne, excludes capital and precursor/yield differences."]}


def water_savings(cooling_hours_saved_per_day: float, cfg: PlantConfig = DEFAULT,
                  production_days: int | None = None) -> dict:
    """Idle-only water saving = h/day * days * flow_m3/h * L/m3 / 1000.

    The L/m3 parameter represents idle drift/blowdown; evaporation saving is zero
    because rejected process heat is unchanged. Saved cooling electricity uses
    baseline cooling kW (pumps + fans together; pump-only kW is not configured).
    No cooling shutdown is recommended until safe thermal after-run is satisfied.
    """
    hours = _nonnegative(cooling_hours_saved_per_day, "cooling_hours_saved_per_day")
    days = cfg.plant.production_days_per_year if production_days is None else production_days
    if hours > 24 or not isinstance(days, (int, np.integer)) or not 0 <= days <= 366:
        raise ValueError("saved hours must be <=24 and production_days an integer in [0,366]")
    m3 = hours * days * cfg.water.pump_flow_m3_per_h * cfg.water.drift_blowdown_litres_per_m3_circulated / 1000
    kwh = hours * days * cfg.baseline.cooling_kw
    return {"water_m3_yr": m3, "drift_blowdown_m3_yr": m3, "evaporation_saved_m3_yr": 0.0,
            "cooling_kwh_saved_yr": kwh, "cooling_hours_saved_per_day": hours,
            "production_days": int(days), "provenance": "modelled", "assumptions": [
                "Same melting and heat rejection: evaporation unchanged; only idle drift/blowdown is avoided.",
                "Configured idle L/m3 is an assumption; actual drift and blowdown require measurement.",
                "Energy uses baseline combined pump/fan power, not an independently measured pump rating; safe after-run must be retained."]}
