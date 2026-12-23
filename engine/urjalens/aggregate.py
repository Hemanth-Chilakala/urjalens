"""Power resampling and energy-conserving local-day summaries."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .config import PlantConfig
from .model import DAILY_COLUMNS
from .tariff import _step_hours, band_mask, rate_rs_per_unit


def interpolate_short_gaps(values: pd.Series | pd.DataFrame, max_minutes: float = 5):
    """Interpolate only complete internal missing runs <= max_minutes; never edges.

    Reindexing makes missing timestamps explicit. A long run remains wholly NaN,
    unlike pandas' limit=5 which would partially fill the first five missing rows.
    """
    if values.empty:
        return values.copy()
    regular = values.reindex(pd.date_range(values.index[0], values.index[-1], freq="1min", name=values.index.name))
    def fill(series):
        missing = series.isna()
        lengths = missing.groupby(missing.ne(missing.shift()).cumsum()).transform("sum")
        return series.where(~(missing & (lengths <= max_minutes)), series.interpolate(method="time", limit_area="inside"))
    return regular.apply(fill) if isinstance(regular, pd.DataFrame) else fill(regular)


def to_resolution(readings: pd.DataFrame, res: str) -> pd.DataFrame:
    """Return left-labelled mean power; supported resolutions are explicit."""
    if res not in ("1min", "15min", "1h", "1d"):
        raise ValueError(f"Unsupported resolution: {res}")
    return readings.resample("1D" if res == "1d" else res, closed="left", label="left").mean()


def apparent_kva(readings: pd.DataFrame) -> pd.Series:
    """Incomer apparent power from simultaneously measured kW and kvar."""
    return np.hypot(readings["incomer_kw"], readings["incomer_kvar"]).rename("kva")


def production_calendar(dates, cfg: PlantConfig) -> np.ndarray:
    """Planned production days from the plant calendar (weekly off days, holidays)."""
    index = pd.DatetimeIndex(pd.to_datetime(pd.Series(list(dates))))
    holidays = {pd.Timestamp(h).date() for h in cfg.plant.holidays}
    return np.asarray(~index.day_of_week.isin(cfg.plant.weekly_off_days)
                      & ~pd.Index(index.date).isin(holidays), dtype=bool)


def unresolved_incomer_minutes(readings: pd.DataFrame, tz: str | None = None,
                               column: str = "incomer_kw") -> dict:
    """Count unresolved minutes per local calendar day after <=5 min internal interpolation.

    Counts explicit NaNs (including edge NaNs and runs >5 min), non-finite or
    negative values, and dropped timestamp rows against a full 1,440-minute day.
    """
    if readings.empty or column not in readings:
        return {}
    series = readings[column]
    if tz is not None and isinstance(series.index, pd.DatetimeIndex) and series.index.tz is not None:
        series = series.tz_convert(tz)
    filled = interpolate_short_gaps(series)
    values = filled.to_numpy(dtype=float)
    valid = pd.Series(np.isfinite(values) & (values >= 0), index=filled.index)
    counts = valid.resample("1D").sum()
    return {ts.date(): int(max(0, 1440 - int(v))) for ts, v in counts.items()}


def daily_summary(readings: pd.DataFrame, heats: pd.DataFrame, phases: pd.DataFrame,
                  cfg: PlantConfig, *, heat_log: pd.DataFrame | None = None) -> pd.DataFrame:
    """Integrate available minutes, interpolating internal gaps <=5 min only.

    Longer gaps are omitted without scaling; ``coverage`` is the original observed
    incomer-minute share of a complete local day. Days with unresolved incomer
    minutes after short-gap interpolation are recorded in
    ``attrs["unresolved_incomer_min"]`` and have NaN ``sec_kwh_per_t_good`` and
    ``peak_share``. ``power_factor`` always sums kWh and kVAh over the exact same
    paired valid minutes. ``sec_kwh_per_t_good`` is computed only on production
    days with zero unresolved incomer minutes, all detected heats carrying an
    accepted weight, and detected heats explaining the furnace energy threshold.
    Demand charges are excluded; blocks with missing data cannot establish MD.

    Production status comes from the plant calendar and the operator heat log
    (when supplied), never from detected heats alone: a calendar or logged
    production day stays a production day if detection or the meter loses its
    heats (the M&V gate then excludes it). Detected heats on an off day still
    mark it as production. ``production_source`` records which sources agreed.
    """
    if readings.empty:
        return pd.DataFrame(columns=DAILY_COLUMNS)
    from .mv import HEAT_ENERGY_MIN
    coverage = readings.incomer_kw.notna().resample("1D").sum() / 1440
    unres_map = unresolved_incomer_minutes(readings, tz=cfg.plant.timezone)
    readings = interpolate_short_gaps(readings)
    step = _step_hours(readings.index)
    kw = readings.incomer_kw
    kvar = readings.incomer_kvar
    kva = apparent_kva(readings)
    peak = band_mask(readings.index, cfg.tariff, "peak")
    billed = kw if cfg.tariff.billing_unit == "kWh" else kva
    energy = pd.DataFrame({"kwh": kw * step, "kvah": kva * step,
        "kwh_furnace": readings.furnace * step,
        "cost_rs": billed * step * rate_rs_per_unit(readings.index, cfg.tariff),
        "peak_kwh": kw * step * peak}).resample("1D").sum(min_count=1)
    # Power factor must divide kWh and kVAh over the exact same valid minutes.
    paired = np.isfinite(kw.to_numpy(dtype=float)) & (kw.to_numpy(dtype=float) >= 0) & np.isfinite(kvar.to_numpy(dtype=float))
    kwh_paired = (kw.where(paired) * step).resample("1D").sum(min_count=1)
    kvah_paired = (kva.where(paired) * step).resample("1D").sum(min_count=1)
    blocks = kva.resample(f"{cfg.tariff.md_interval_min}min")
    energy["max_demand_kva"] = blocks.mean().where(blocks.count() == cfg.tariff.md_interval_min).resample("1D").max()
    energy["coverage"] = coverage
    energy["date"] = energy.index.date
    unresolved = energy.date.map(lambda d: unres_map.get(d, 1440)).astype(int)
    h = heats.copy()
    if not h.empty:
        h["tonnes"] = h.tonnes.where(h.tonnes.between(.5, 3))
        h["date"] = pd.DatetimeIndex(h.start).tz_convert(cfg.plant.timezone).date
        production = h.groupby("date").agg(heats=("heat_id", "count"), liquid_t=("tonnes", lambda x: x.sum(min_count=1)),
                                           heat_kwh=("kwh", "sum"), heats_matched=("tonnes", "count"))
        energy = energy.join(production, on="date")
    else:
        energy["heats"], energy["liquid_t"], energy["heat_kwh"], energy["heats_matched"] = 0, 0.0, 0.0, 0
    energy["heat_kwh"] = energy.heat_kwh.fillna(0.0)
    energy["heats_matched"] = energy.heats_matched.fillna(0).astype(int)
    energy["heats"] = energy.heats.fillna(0).astype(int)
    if heat_log is not None and len(heat_log) and "date" in heat_log:
        logged = pd.Series(pd.to_datetime(heat_log["date"]).dt.date).value_counts()
        energy["heats_logged"] = energy.date.map(logged).fillna(0).astype(int)
    else:
        energy["heats_logged"] = 0
    calendar = production_calendar(energy.date, cfg)
    sources = np.column_stack([calendar, energy.heats_logged.to_numpy() > 0, energy.heats.to_numpy() > 0])
    names = np.array(["calendar", "heat_log", "detected_heats"])
    energy["production_day"] = sources.any(axis=1)
    energy["production_source"] = ["+".join(names[row]) if row.any() else "none" for row in sources]
    energy.loc[~energy.production_day, "liquid_t"] = 0.0
    energy["good_t"] = energy.liquid_t * cfg.plant.casting_yield
    energy["power_factor"] = kwh_paired / kvah_paired.replace(0, np.nan)
    energy["peak_share"] = energy.peak_kwh / energy.kwh.replace(0, np.nan)
    energy.loc[unresolved > 0, "peak_share"] = np.nan
    furnace_share = energy.heat_kwh / energy.kwh_furnace.where(energy.kwh_furnace > 0)
    sec_eligible = (
        energy.production_day
        & (unresolved == 0)
        & np.isfinite(energy.kwh) & (energy.kwh > 0)
        & (energy.heats > 0)
        & (energy.heats_matched == energy.heats)
        & np.isfinite(energy.good_t) & (energy.good_t > 0)
        & (furnace_share >= HEAT_ENERGY_MIN)
    )
    energy["sec_kwh_per_t_good"] = (energy.kwh / energy.good_t.replace(0, np.nan)).where(sec_eligible)
    energy["phase"] = energy.date.map(phases.set_index("date").phase)
    result = energy.loc[:, DAILY_COLUMNS].reset_index(drop=True)
    result.attrs["unresolved_incomer_min"] = unres_map
    return result
