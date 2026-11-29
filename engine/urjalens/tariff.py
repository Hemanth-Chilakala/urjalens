"""ToD bands, kWh/kVAh energy charge, demand floor, PF penalty and monthly bill."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .config import Tariff


def tod_multiplier(hour: float, t: Tariff) -> float:
    """ToD multiplier for a (fractional) hour of day."""
    return float(t.band_at(hour)[3])


def tod_band(hour: float, t: Tariff) -> str:
    """'peak' | 'night' | 'solar' | 'normal' for a (fractional) hour of day."""
    return t.band_at(hour)[0]


def _hours(index: pd.DatetimeIndex) -> np.ndarray:
    return np.asarray(index.hour + index.minute / 60.0, dtype=float)


def multipliers_for_index(index: pd.DatetimeIndex, t: Tariff) -> np.ndarray:
    """Vectorised ToD multiplier for each timestamp (uses the timestamp's local hour)."""
    hours = _hours(index)
    out = np.ones(len(index), dtype=float)
    for _, start, end, multiplier in t.bands:
        out[(hours >= start) & (hours < end)] = multiplier
    return out


def band_mask(index: pd.DatetimeIndex, t: Tariff, band: str = "peak") -> np.ndarray:
    """Boolean mask of timestamps inside every band with this name."""
    hours = _hours(index)
    mask = np.zeros(len(index), dtype=bool)
    for name, start, end, _ in t.bands:
        if name == band:
            mask |= (hours >= start) & (hours < end)
    return mask


def hour_in_band(hour: float, t: Tariff, band: str = "peak") -> bool:
    return tod_band(hour, t) == band


def band_windows(t: Tariff, band: str = "peak") -> list[tuple[float, float]]:
    return [(start, end) for name, start, end, _ in t.bands if name == band]


def rate_rs_per_unit(index: pd.DatetimeIndex, t: Tariff) -> np.ndarray:
    """Energy rate (Rs per billed kWh or kVAh) applicable at each timestamp."""
    return t.energy_rs_per_unit * multipliers_for_index(index, t)


# Older name kept for callers; the unit follows ``Tariff.billing_unit``.
rate_rs_per_kvah = rate_rs_per_unit


def billed_units(kw, power_factor, t: Tariff):
    """Billed power: kW for kWh billing, kW/PF (= kVA) for kVAh billing."""
    return np.asarray(kw, dtype=float) * t.unit_factor(np.asarray(power_factor, dtype=float))


def energy_charge_rs(kw: pd.Series, power_factor: float | pd.Series, t: Tariff) -> float:
    """Energy charge for a kW series on a regular DatetimeIndex (no PF penalty)."""
    if len(kw) == 0:
        return 0.0
    step_h = _step_hours(kw.index)
    units = billed_units(kw.to_numpy(dtype=float), power_factor, t) * step_h
    return float((units * rate_rs_per_unit(kw.index, t)).sum())


def max_demand_kva(kva: pd.Series, t: Tariff) -> float:
    """Highest ``md_interval_min``-minute block-average kVA (DISCOM MD definition)."""
    if len(kva) == 0:
        return 0.0
    return float(kva.resample(f"{t.md_interval_min}min").mean().max())


def demand_charge_rs(md_kva_by_month: dict | pd.Series, t: Tariff,
                     contract_demand_kva: float | None = None) -> float:
    """Demand charge on max(recorded MD, floor x sanctioned) for each month.

    Without a contract demand the floor is not applied (recorded MD only).
    """
    vals = md_kva_by_month.values() if isinstance(md_kva_by_month, dict) else md_kva_by_month
    return float(sum(t.billable_kva(float(v), contract_demand_kva) for v in vals) * t.demand_rs_per_kva_month)


def monthly_bill(readings: pd.DataFrame, t: Tariff, contract_demand_kva: float, *,
                 cadence_s: int = 60, md_min_valid_minutes: int | None = None,
                 period_start=None, period_end=None) -> dict:
    """Month-to-date bill from 1-minute incomer kW/kvar (missing minutes not filled).

    Each valid row is one ``cadence_s`` sample (default 60 s): energy = sum of
    valid kW x cadence, never a duration inferred after dropping gaps. A 15-min
    MD block counts only with ``md_min_valid_minutes`` valid samples (default:
    all of them). Demand is the full monthly charge on max(recorded MD, floor).
    The PF compensation uses the period's energy-weighted PF. Electricity tax
    (para 3.1.1.14), duties and other charges are excluded.

    ``status``: "ok" (complete coverage), "partial" (some minutes missing) or
    "estimated_floor_only" (no valid observation: the demand floor is the only
    charge and nothing was measured). ``coverage`` reports expected and valid
    samples over [period_start, period_end) (default: the readings' span).
    """
    if cadence_s <= 0:
        raise ValueError("cadence_s must be positive")
    step = cadence_s / 3600.0
    per_block = int(round(t.md_interval_min * 60 / cadence_s))
    need = per_block if md_min_valid_minutes is None else int(md_min_valid_minutes)
    if not 1 <= need <= per_block:
        raise ValueError("md_min_valid_minutes must lie in [1, samples per MD block]")
    frame = readings[["incomer_kw", "incomer_kvar"]]
    valid_mask = np.isfinite(frame.to_numpy(dtype=float)).all(axis=1)
    frame = frame.loc[valid_mask]
    floor = t.floor_kva(contract_demand_kva)
    start = pd.Timestamp(period_start) if period_start is not None else (readings.index[0] if len(readings) else None)
    end = (pd.Timestamp(period_end) if period_end is not None
           else (readings.index[-1] + pd.Timedelta(seconds=cadence_s) if len(readings) else None))
    expected = int(round((end - start).total_seconds() / cadence_s)) if start is not None and end is not None else 0
    bands = sorted({b[0] for b in t.bands}, key=lambda b: ("peak", "normal", "solar", "night").index(b))
    coverage = dict(expected_samples=expected, valid_samples=int(len(frame)), cadence_s=cadence_s,
                    share=(len(frame) / expected) if expected else 0.0, md_blocks_complete=0,
                    md_min_valid_minutes=need, period_start=start.isoformat() if start is not None else None,
                    period_end=end.isoformat() if end is not None else None)
    if frame.empty:
        return dict(kwh=0.0, kvah=0.0, md_kva=None, billable_kva=floor, floor_kva=floor, pf=None,
                    energy_rs=0.0, demand_rs=floor * t.demand_rs_per_kva_month, pf_penalty_rs=0.0,
                    total_rs=floor * t.demand_rs_per_kva_month, kwh_by_band={b: 0.0 for b in bands},
                    status="estimated_floor_only", coverage=coverage, electricity_tax_included=False,
                    note="No valid meter samples in this period: only the demand floor is shown; nothing was measured.")
    kva = np.hypot(frame.incomer_kw, frame.incomer_kvar)
    kwh = float(frame.incomer_kw.sum() * step)
    kvah = float(kva.sum() * step)
    pf = kwh / kvah if kvah else float("nan")
    units = frame.incomer_kw if t.billing_unit == "kWh" else kva
    energy = float((units * step * rate_rs_per_unit(frame.index, t)).sum())
    kw = frame.incomer_kw.to_numpy()
    kwh_by_band = {b: float(kw[band_mask(frame.index, t, b)].sum() * step) for b in bands}
    blocks = kva.resample(f"{t.md_interval_min}min")
    complete = blocks.count() >= need
    md = blocks.mean().where(complete).max()
    coverage["md_blocks_complete"] = int(complete.sum())
    md = float(md) if pd.notna(md) else 0.0
    billable = t.billable_kva(md, contract_demand_kva)
    demand = billable * t.demand_rs_per_kva_month
    penalty = t.pf_penalty_rs(energy, pf)
    status = "ok" if expected and len(frame) >= expected else "partial"
    return dict(kwh=kwh, kvah=kvah, md_kva=md, billable_kva=billable, floor_kva=floor,
                pf=pf, energy_rs=energy, demand_rs=demand, pf_penalty_rs=penalty, total_rs=energy + demand + penalty,
                kwh_by_band=kwh_by_band, status=status, coverage=coverage, electricity_tax_included=False,
                note=("Electricity tax (para 3.1.1.14) not included." if status == "ok" else
                      f"{coverage['share']:.1%} of samples present; missing minutes are not filled. "
                      "Electricity tax (para 3.1.1.14) not included."))


def contract_demand_rightsizing(monthly_md_kva, t: Tariff, current_cd_kva: float,
                                candidates=(1850.0, 1800.0, 1750.0), margin_kva: float = 0.0) -> dict:
    """Owner option (not in the headline): savings from lowering the contracted demand.

    Saving/yr = mean over months of (billable_before - max(MD, floor share x new CD))
    x demand rate x 12, with billable_before = max(MD, floor share x current CD).
    Any month whose MD exceeds a candidate CD (+ ``margin_kva``) is a levy risk for
    exceeding contracted demand. The TN Supply Code procedure for reducing demand
    must be checked; this is a screen, not advice to file.
    """
    values = list(monthly_md_kva.values()) if isinstance(monthly_md_kva, dict) else list(monthly_md_kva)
    mds = np.asarray(values, dtype=float)
    if not len(mds) or not np.isfinite(mds).all() or (mds < 0).any():
        raise ValueError("monthly MDs must be finite, non-negative and non-empty")
    before = np.maximum(mds, t.demand_floor_share * current_cd_kva)
    rows = []
    for cd in candidates:
        cd = float(cd)
        after = np.maximum(mds, t.demand_floor_share * cd)
        saving = float((before - after).mean() * t.demand_rs_per_kva_month * 12)
        exceed = int((mds > cd - margin_kva).sum())
        rows.append(dict(contract_demand_kva=cd, floor_kva=t.demand_floor_share * cd,
                         billable_kva_mean=float(after.mean()), saving_rs_yr=saving,
                         months_md_above_cd=exceed, max_md_kva=float(mds.max()),
                         headroom_kva=float(cd - mds.max()), levy_risk=bool(exceed > 0),
                         verdict=("Levy risk: a month's MD exceeded this CD" if exceed else
                                  "No month above this CD in the data")))
    return dict(current_cd_kva=float(current_cd_kva), current_floor_kva=t.demand_floor_share * current_cd_kva,
                months=len(mds), billable_kva_before_mean=float(before.mean()),
                demand_rs_per_kva_month=t.demand_rs_per_kva_month, rows=rows, in_headline=False,
                basis=("(billable before - max(MD, 90% x new CD)) x Rs/kVA/month x 12 on monthly MDs "
                       "(para 3.1.1.7). Owner option, not added to the headline; check the TN Supply Code "
                       "procedure and the 'levy for exceeding contracted demand' before filing."),
                provenance="modelled")


def green_tariff_option(t: Tariff, grid_ef_t_per_mwh: float, annual_kwh: float | None = None) -> dict:
    """TNPDCL Green Energy Consumption certificate at (1 + premium) x tariff (para 3.1.1.12).

    Extra Rs/kWh = premium x energy rate; Rs per t CO2 = extra / grid EF. Market-based
    Scope 2 only: it does not change CBAM embedded emissions for iron and steel.
    """
    extra = t.energy_rs_per_unit * t.green_energy_premium_share
    per_t = extra / (grid_ef_t_per_mwh / 1000) if grid_ef_t_per_mwh > 0 else None
    out = dict(premium_share=t.green_energy_premium_share, extra_rs_per_kwh=extra, rs_per_t_co2=per_t,
               grid_ef_t_per_mwh=grid_ef_t_per_mwh, in_headline=False,
               scope="Market-based Scope 2 only; not CBAM embedded emissions for iron and steel.",
               source="TNERC T.O. 6 of 2025, para 3.1.1.12 (certificate at 110% of the category tariff)",
               provenance="modelled")
    if annual_kwh is not None:
        out.update(annual_kwh=float(annual_kwh), annual_extra_rs=float(annual_kwh * extra),
                   annual_t_co2_market_based=float(annual_kwh * grid_ef_t_per_mwh / 1000))
    return out


def _step_hours(index: pd.DatetimeIndex) -> float:
    if len(index) < 2:
        return 1 / 60
    return float(pd.Series(index).diff().median().total_seconds() / 3600.0)
