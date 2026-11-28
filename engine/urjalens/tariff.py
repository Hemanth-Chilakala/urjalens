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


def monthly_bill(readings: pd.DataFrame, t: Tariff, contract_demand_kva: float) -> dict:
    """Month-to-date bill from 1-minute incomer kW/kvar (missing minutes not filled).

    Energy is billed in the tariff's unit at ToD rates. Demand is the full
    monthly charge on max(recorded 15-min MD, floor). The PF penalty uses the
    period's energy-weighted PF. Taxes, duties and other charges are excluded.
    """
    frame = readings[["incomer_kw", "incomer_kvar"]].dropna()
    if frame.empty:
        floor = t.floor_kva(contract_demand_kva)
        return dict(kwh=0.0, kvah=0.0, md_kva=None, billable_kva=floor, floor_kva=floor, pf=None,
                    energy_rs=0.0, demand_rs=floor * t.demand_rs_per_kva_month, pf_penalty_rs=0.0,
                    total_rs=floor * t.demand_rs_per_kva_month)
    step = _step_hours(frame.index)
    kva = np.hypot(frame.incomer_kw, frame.incomer_kvar)
    kwh = float(frame.incomer_kw.sum() * step)
    kvah = float(kva.sum() * step)
    pf = kwh / kvah if kvah else float("nan")
    units = frame.incomer_kw if t.billing_unit == "kWh" else kva
    energy = float((units * step * rate_rs_per_unit(frame.index, t)).sum())
    blocks = kva.resample(f"{t.md_interval_min}min")
    md = blocks.mean().where(blocks.count() == t.md_interval_min / (step * 60)).max()
    md = float(md) if pd.notna(md) else 0.0
    billable = t.billable_kva(md, contract_demand_kva)
    demand = billable * t.demand_rs_per_kva_month
    penalty = t.pf_penalty_rs(energy, pf)
    return dict(kwh=kwh, kvah=kvah, md_kva=md, billable_kva=billable, floor_kva=t.floor_kva(contract_demand_kva),
                pf=pf, energy_rs=energy, demand_rs=demand, pf_penalty_rs=penalty, total_rs=energy + demand + penalty)


def _step_hours(index: pd.DatetimeIndex) -> float:
    if len(index) < 2:
        return 1 / 60
    return float(pd.Series(index).diff().median().total_seconds() / 3600.0)
