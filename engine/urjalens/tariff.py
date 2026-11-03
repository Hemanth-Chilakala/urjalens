"""ToD tariff, kVAh energy charge and maximum-demand charge."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .config import Tariff


def tod_multiplier(hour: float, t: Tariff) -> float:
    """ToD multiplier for a (fractional) hour of day. Solar wins if windows overlap."""
    if t.solar_window[0] <= hour < t.solar_window[1]:
        return t.solar_multiplier
    if t.peak_window[0] <= hour < t.peak_window[1]:
        return t.peak_multiplier
    return t.normal_multiplier


def tod_band(hour: float, t: Tariff) -> str:
    """'solar' | 'peak' | 'normal' for a (fractional) hour of day."""
    if t.solar_window[0] <= hour < t.solar_window[1]:
        return "solar"
    if t.peak_window[0] <= hour < t.peak_window[1]:
        return "peak"
    return "normal"


def multipliers_for_index(index: pd.DatetimeIndex, t: Tariff) -> np.ndarray:
    """Vectorised ToD multiplier for each timestamp (uses the timestamp's local hour)."""
    hours = index.hour + index.minute / 60.0
    out = np.full(len(index), t.normal_multiplier, dtype=float)
    peak = (hours >= t.peak_window[0]) & (hours < t.peak_window[1])
    solar = (hours >= t.solar_window[0]) & (hours < t.solar_window[1])
    out[peak] = t.peak_multiplier
    out[solar] = t.solar_multiplier
    return out


def rate_rs_per_kvah(index: pd.DatetimeIndex, t: Tariff) -> np.ndarray:
    """Energy rate (Rs/kVAh) applicable at each timestamp."""
    return t.energy_rs_per_kvah * multipliers_for_index(index, t)


def energy_charge_rs(kw: pd.Series, power_factor: float | pd.Series, t: Tariff) -> float:
    """Energy charge for a kW series on a regular DatetimeIndex (kVAh = kWh / PF)."""
    if len(kw) == 0:
        return 0.0
    step_h = _step_hours(kw.index)
    kvah = kw.to_numpy(dtype=float) * step_h / np.asarray(power_factor, dtype=float)
    return float((kvah * rate_rs_per_kvah(kw.index, t)).sum())


def max_demand_kva(kva: pd.Series, t: Tariff) -> float:
    """Highest ``md_interval_min``-minute block-average kVA (DISCOM MD definition)."""
    if len(kva) == 0:
        return 0.0
    return float(kva.resample(f"{t.md_interval_min}min").mean().max())


def demand_charge_rs(md_kva_by_month: dict | pd.Series, t: Tariff) -> float:
    """Demand charge for the given monthly maximum demands."""
    vals = md_kva_by_month.values() if isinstance(md_kva_by_month, dict) else md_kva_by_month
    return float(sum(vals) * t.demand_rs_per_kva_month)


def _step_hours(index: pd.DatetimeIndex) -> float:
    if len(index) < 2:
        return 1 / 60
    return float(pd.Series(index).diff().median().total_seconds() / 3600.0)
