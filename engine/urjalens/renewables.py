"""Illustrative PV, green-power, fuel-switch and idle-cooling planning models."""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig
from .tariff import rate_rs_per_unit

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
    rates = rate_rs_per_unit(load_kw.index, cfg.tariff) * cfg.tariff.unit_factor(power_factor)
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
                no_export = float((self_use * rates).sum() * step * factor - om)
                first = (float(pv.sum() * step * factor), float(self_use.sum() * step * factor),
                         float(exports.sum() * step * factor), saving, no_export)
        gen, used, exported, saving, no_export = first
        rows.append({"kwp": float(kwp), "gen_kwh": gen, "self_kwh": used,
                     "export_kwh": exported, "self_share": used / gen if gen else 0.0,
                     "saving_rs_yr": saving, "capex_rs": capex,
                     "payback_yr": capex / saving if saving > 0 else None,
                     "npv_rs": float(npv), "t_co2_yr": used * (cfg.carbon.grid_ef_t_per_mwh - GREEN_EF_T_PER_MWH) / 1000,
                     # Sensitivity: exports earn nothing (no net metering / banking credit).
                     "zero_export": {"saving_rs_yr": no_export,
                                     "payback_yr": capex / no_export if no_export > 0 else None},
                     "at_roof_limit": bool(np.isclose(kwp, limit))})
    recommended = max(rows, key=lambda r: r["npv_rs"])
    return {"rows": rows, "recommended_kwp": recommended["kwp"], "roof_limit_kwp": limit,
            "annualisation_factor": factor, "provenance": "modelled", "assumptions": [
                f"Observed {len(load) * step / 24:g} days repeated to 365 days; factor {factor:.6g}. Seasonal and production-day representativeness are not guaranteed.",
                "Annual calendar yield normalised; monthly weights and seeded mean-one daily cloudiness are illustrative, not measured weather.",
                f"Self-use valued at the timestamp ToD rate per billed unit ({cfg.tariff.billing_unit}, PF {power_factor:g} where kVAh). Demand-charge savings excluded.",
                f"Export credit Rs {s.export_rs_per_kwh:g}/kWh is an assumption; the zero-export case values exports at nothing.",
                "The best size can sit at the assumed roof limit: it is the best tested size, not an unconstrained optimum.",
                "Generation degrades annually; self/export split recomputed. Constant O&M; no inflation, tax, financing or replacement costs.",
                "Avoided CO2 covers self-use only with zero operational PV EF; lifecycle emissions excluded.",
                s.rooftop_network_charge_note]}


def _grid_rate(cfg: PlantConfig, hours: tuple[float, float] = (0.0, 24.0)) -> float:
    """Mean Rs/kWh over [start, end) hours, flat load (billed unit converted to kWh)."""
    # Assumption: flat kWh distribution when no measured average is supplied.
    index = pd.date_range("2025-01-01", periods=24 * 4, freq="15min")
    h = index.hour + index.minute / 60
    sel = index[(h >= hours[0]) & (h < hours[1])]
    return float(rate_rs_per_unit(sel, cfg.tariff).mean() * cfg.tariff.unit_factor(cfg.urjalens.power_factor))


def daytime_share(load_kw: pd.Series, cfg: PlantConfig = DEFAULT) -> float:
    """Share of load kWh inside the solar open-access supply hours."""
    if len(load_kw) == 0 or float(load_kw.sum()) <= 0:
        return 0.0
    a, b = cfg.solar.open_access_supply_hours
    h = load_kw.index.hour + load_kw.index.minute / 60
    return float(load_kw[(h >= a) & (h < b)].sum() / load_kw.sum())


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
                cfg: PlantConfig = DEFAULT, avg_grid_rs_per_kwh: float | None = None,
                coverage_share: float | None = None, load_kw: pd.Series | None = None,
                rooftop_kwp: float = 0.0) -> dict:
    """Solar green open access screening: daytime supply, published charges, break-even.

    Eligibility uses sanctioned load in kW (contract kVA x PF as a proxy) against
    the 100 kW GEOA threshold. Solar OA can match load only in
    ``open_access_supply_hours`` without banking or storage. With ``load_kw`` the
    OA supply is dispatched against the residual grid load after rooftop solar
    self-use (``rooftop_kwp``), so the same kWh are never claimed twice, and the
    avoided rate is load-weighted on that residual. Without it, ``coverage_share``
    of ``annual_kwh`` at a clock-weighted (or given) rate is used.

    Output: the break-even generator tariff = avoided grid rate - wheeling
    (Rs 1.04) - cross-subsidy surcharge (Rs 1.99) (T.O. 6 of 2025 para 2.4.2),
    before transmission losses, and the same with the additional surcharge.
    No annual saving is claimed without a generator quote. CO2 is shown for both
    attribute cases.
    """
    s = cfg.solar
    energy = _nonnegative(annual_kwh, "annual_kwh")
    cd = _nonnegative(contract_demand_kva, "contract_demand_kva")
    hours = s.open_access_supply_hours
    cd_kw = cd * cfg.urjalens.power_factor
    eligible = cd_kw >= s.open_access_min_cd_kw
    method = "flat"
    residual_note = None
    if load_kw is not None:
        step = _step_h(load_kw.index)
        load = load_kw.to_numpy(float)
        if not np.isfinite(load).all() or (load < 0).any():
            raise ValueError("load must be finite and nonnegative")
        factor = ANNUAL_HOURS / (len(load) * step)
        pv = pv_profile(load_kw.index, _nonnegative(rooftop_kwp, "rooftop_kwp"), cfg).to_numpy()
        residual = np.maximum(0.0, load - pv)
        h = load_kw.index.hour + load_kw.index.minute / 60
        window = np.asarray((h >= hours[0]) & (h < hours[1]))
        rates = rate_rs_per_unit(load_kw.index, cfg.tariff) * cfg.tariff.unit_factor(cfg.urjalens.power_factor)
        covered = float(residual[window].sum() * step * factor)
        grid = float((residual[window] * rates[window]).sum() / residual[window].sum()) if residual[window].sum() > 0 else 0.0
        share = covered / energy if energy > 0 else 0.0
        method = "residual"
        residual_note = (f"OA dispatched against the residual load after {rooftop_kwp:g} kWp rooftop self-use "
                         f"({float(np.minimum(load, pv)[window].sum() * step * factor):,.0f} kWh/yr in the supply window); "
                         "the contracted OA capacity is assumed to meet that residual.")
    else:
        share = (hours[1] - hours[0]) / 24 if coverage_share is None else float(coverage_share)
        if not 0 <= share <= 1:
            raise ValueError("coverage_share must be in [0, 1]")
        grid = _grid_rate(cfg, hours) if avg_grid_rs_per_kwh is None else _nonnegative(avg_grid_rs_per_kwh, "avg_grid_rs_per_kwh")
        covered = energy * share
    wheeling, css = s.open_access_wheeling_rs_per_kwh, s.open_access_css_rs_per_kwh
    surcharge = s.open_access_additional_surcharge_rs_per_kwh
    break_even = grid - wheeling - css
    charges = [{"name": name, "rs_per_kwh": value, "source": source}
               for name, value, source in s.open_access_charges]
    ef = cfg.carbon.grid_ef_t_per_mwh
    return {"eligible": eligible, "contract_demand_kw_proxy": cd_kw,
            "eligible_using_kw_proxy": eligible, "eligible_using_kva": cd >= s.open_access_min_cd_kw,
            "threshold_kw": s.open_access_min_cd_kw,
            "supply": "solar", "supply_hours": list(hours), "coverage_share": share, "dispatch": method,
            "rooftop_kwp": float(rooftop_kwp), "residual_note": residual_note,
            "annual_kwh": energy, "covered_kwh_yr": covered,
            "grid_rs_per_kwh": grid, "avoided_rate_basis": ("load-weighted ToD rate on the residual load in the supply hours"
                                                             if method == "residual" else "mean ToD rate in the supply hours"),
            "wheeling_rs_per_kwh": wheeling, "css_rs_per_kwh": css, "additional_surcharge_rs_per_kwh": surcharge,
            "break_even_generator_rs_per_kwh": break_even,
            "break_even_generator_with_as_rs_per_kwh": break_even - surcharge,
            "break_even_note": (f"A generator tariff below Rs {break_even:.2f}/kWh (Rs {break_even - surcharge:.2f} if the "
                                "additional surcharge applies) beats the avoided grid energy rate, before transmission "
                                "losses and banking. Group captive usually avoids the CSS in TN (confirm)."),
            "landed_rs_per_kwh_note": "quote needed", "charges": charges,
            "co2": {"attributes_retired_t_yr": covered * (ef - GREEN_EF_T_PER_MWH) / 1000 if eligible else 0.0,
                    "attributes_not_retired_t_yr": 0.0,
                    "note": "Market-based: zero EF only if the green attributes are retired for the plant; otherwise the grid factor applies."},
            "t_co2_avoided_yr": covered * (ef - GREEN_EF_T_PER_MWH) / 1000 if eligible else 0.0,
            "t_co2_avoided_basis": "only if the green attributes are retired for the plant",
            "green_attributes_note": ("CO2 is counted only if the green attributes (GEOA green certificate or RECs) "
                                      "are retired for the plant; otherwise the grid factor still applies."),
            "provenance": "modelled", "assumptions": [
                "Green Energy Open Access Rules 2022: 100 kW threshold; screened on contract kVA x PF as a kW proxy. Confirm sanctioned kW with the DISCOM.",
                f"Solar open access supplies {hours[0]:02.0f}:00-{hours[1]:02.0f}:00 only (no banking or storage): {share:.0%} of plant kWh.",
                f"Wheeling Rs {wheeling:.2f} and cross-subsidy surcharge Rs {css:.2f} per kWh: TNERC T.O. 6 of 2025 para 2.4.2 (FY2025-26). "
                f"Additional surcharge Rs {surcharge:.2f} may not apply to GEOA consumers who pay fixed charges (GEOA Rules 2022); confirm.",
                "Break-even is before transmission losses, banking and the generator's own terms; no annual saving is claimed without a quote. Demand charges unchanged.",
                "Zero operating EF applies only with retired green attributes; full green supply of the whole load is a separate hypothetical."]}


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
                                   "saving_rs_yr": lpg_cost - green_cost, "t_co2_saved_yr": lpg_co2 - electric_kwh * GREEN_EF_T_PER_MWH / 1000,
                                   "label": "hypothetical: 100% green supply with retired attributes at the assumed landed price"}}
    coke = f.cupola_coke_ratio * f.coke_t_co2_per_t
    cupola = coke + f.cupola_blower_kwh_per_t * ef / 1000
    induction = sec * ef / 1000
    denominator = sec - f.cupola_blower_kwh_per_t
    # None means induction already wins at every nonnegative grid EF (coke > 0).
    break_even = coke * 1000 / denominator if denominator > 0 else None
    # Coke ratio at which a cupola emits as much as induction on today's grid:
    # coke_ratio x coke_EF + blower kWh x EF = induction kWh x EF.
    break_even_coke = ((induction - f.cupola_blower_kwh_per_t * ef / 1000) / f.coke_t_co2_per_t
                       if f.coke_t_co2_per_t > 0 else None)
    lower = induction < cupola
    verdict = ("Induction on the current grid is lower-carbon than the cupola under these assumptions."
               if lower else "Induction on the current grid is not lower-carbon than the cupola under these assumptions.")
    melting = {"cupola_t_co2_per_t": cupola, "induction_grid_t_co2_per_t": induction,
               "induction_solar_mix_t_co2_per_t": sec * mixed_ef / 1000,
               "induction_green_t_co2_per_t": sec * GREEN_EF_T_PER_MWH / 1000,
               "solar_share": solar_share, "break_even_grid_ef": break_even,
               "break_even_grid_ef_unit": "t CO2/MWh", "verdict": verdict,
               "coke_ratio": f.cupola_coke_ratio, "break_even_coke_ratio": break_even_coke,
               "break_even_coke_ratio_unit": "t coke / t liquid metal",
               "break_even_coke_note": (f"A cupola running above {break_even_coke:.3f} t coke/t emits more than induction on the "
                                        f"{ef:.3f} t/MWh grid; below it, induction on grid power is higher-carbon."
                                        if break_even_coke is not None else None),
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
