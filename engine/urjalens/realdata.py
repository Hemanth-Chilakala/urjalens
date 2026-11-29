"""Measured UCI steel data and a configurable Indian HT block-survey importer.

UCI dataset 851 is Korean steel-plant data, not an Indian-foundry measurement.
Indian tariff counterfactuals and baseload heuristics are explicitly modelled.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig
from .tariff import demand_charge_rs, rate_rs_per_kvah, tod_band

UCI_PATH = Path(__file__).resolve().parents[2] / "data/public/uci_steel_industry/Steel_industry_data.csv"
_UCI_COLUMNS = {
    "Usage_kWh": "kwh", "Lagging_Current_Reactive.Power_kVarh": "kvarh_lag",
    "Leading_Current_Reactive_Power_kVarh": "kvarh_lead", "CO2(tCO2)": "co2_t",
    "Lagging_Current_Power_Factor": "pf_lag", "Leading_Current_Power_Factor": "pf_lead",
    "NSM": "nsm", "WeekStatus": "week_status", "Day_of_week": "day_of_week", "Load_Type": "load_type",
}
# Assumption: 365 days for annualising partial measured samples; not a forecast.
_YEAR_HOURS = 365 * 24


def load_uci_steel(path: Path | None = None) -> pd.DataFrame:
    """Load UCI into tz-naive Korean local, left-labelled 15-minute blocks.

    File inspection: each dated group lists 00:15 ... 23:45, then 00:00 on
    that SAME date, with the same weekday. Thus 00:00 denotes end-of-day
    midnight, inferred as next-day 00:00. All labels denote block ends; shift
    back 15 min after correcting midnight. Result: Jan 1 00:00 to Dec 31 23:45.
    This is an inference from row order/NSM, not an explicit source guarantee.
    """
    raw = pd.read_csv(UCI_PATH if path is None else path)
    end = pd.to_datetime(raw.pop("date"), format="%d/%m/%Y %H:%M")
    midnight = (end.dt.hour == 0) & (end.dt.minute == 0)
    end = end + pd.to_timedelta(midnight.astype(int), unit="D")
    raw.index = pd.DatetimeIndex(end - pd.Timedelta(minutes=15), name="ts")
    df = raw.rename(columns=_UCI_COLUMNS).loc[:, list(_UCI_COLUMNS.values())]
    if df.index.has_duplicates or not df.index.is_monotonic_increasing:
        raise ValueError("UCI timestamps are duplicated or out of order")
    numeric = ["kwh", "kvarh_lag", "kvarh_lead", "co2_t", "pf_lag", "pf_lead", "nsm"]
    df[numeric] = df[numeric].apply(pd.to_numeric, errors="raise")
    # Source power factors are percentages. Canonical fractions are [0,1].
    df[["pf_lag", "pf_lead"]] = df[["pf_lag", "pf_lead"]] / 100
    df["kw"] = df.kwh * 4
    df.attrs.update(provenance="measured", interval_min=15,
                    timestamp_convention="Inferred end-labelled; same-date 00:00 moved forward one day, then all blocks shifted back 15 min.")
    return df


def _energy(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    p = df.kwh.to_numpy(float)
    lag = df.kvarh_lag.to_numpy(float)
    lead = df.kvarh_lead.to_numpy(float)
    if not np.isfinite(np.c_[p, lag, lead]).all() or (np.c_[p, lag, lead] < 0).any():
        raise ValueError("energy channels must be finite and nonnegative")
    # Assumption: lag/lead registers are signed contributions within each block.
    # Net Q = lag - lead; apparent block energy is hypot(P,Q), not P+Q or
    # sqrt(P**2+lag**2+lead**2). Sub-block reversals cannot be reconstructed.
    kvah = np.hypot(p, lag - lead)
    pf = np.divide(p, kvah, out=np.ones_like(p), where=kvah > 0)
    return p, kvah, pf


def _interval(df: pd.DataFrame) -> float:
    if not isinstance(df.index, pd.DatetimeIndex) or len(df) < 2:
        raise ValueError("at least two timestamped blocks are required")
    if df.index.has_duplicates or not df.index.is_monotonic_increasing:
        raise ValueError("timestamps must be unique and sorted")
    deltas = np.diff(df.index.as_unit("ns").asi8)
    step = float(np.min(deltas) / 6e10)
    if step not in (15, 30) or np.any(deltas % int(step * 6e10)):
        raise ValueError("expected aligned 15/30-minute energy blocks")
    return step


def analyse_uci(df: pd.DataFrame | None = None, cfg: PlantConfig = DEFAULT) -> dict:
    """JSON-ready measured-data diagnostics with Indian-tariff counterfactuals.

    Billing PF = sum(kWh)/sum(hypot(kWh, lag_kvarh - lead_kvarh)); also report
    the distinct kWh-weighted arithmetic interval PF. PF=0.99 reference retains
    the same real kWh and timestamp rates. Negative penalty means less than the
    reference bill. Monthly demand charges use kVA, not kW. Missing blocks are
    not filled. Night/weekend/off-shift baseload is a heuristic, not proven waste.
    """
    df = load_uci_steel() if df is None else df
    minutes = _interval(df)
    hours = minutes / 60
    p, kvah, pf = _energy(df)
    kw, kva = p / hours, kvah / hours
    total = float(p.sum())
    annual = _YEAR_HOURS / (len(df) * hours)
    rates = rate_rs_per_kvah(df.index, cfg.tariff)
    bands = np.array([tod_band(h + m / 60, cfg.tariff) for h, m in zip(df.index.hour, df.index.minute)])
    peak = bands == "peak"
    # Shift target: the solar band when the tariff has one, else the normal band.
    target_band = "solar" if cfg.tariff.multiplier_of("solar") is not None else "normal"
    target_rate = cfg.tariff.energy_rs_per_unit * (cfg.tariff.multiplier_of(target_band) or 1.0)
    billed = kvah if cfg.tariff.billing_unit == "kVAh" else p
    shift_value = float((billed[peak] * (rates[peak] - target_rate)).sum() * annual)
    pf_month = pd.DataFrame({"kwh": p, "kvah": kvah, "rs": billed * rates}, index=df.index.strftime("%Y-%m")).groupby(level=0).sum()
    pf_penalty = float(sum(cfg.tariff.pf_penalty_rs(r.rs, r.kwh / r.kvah if r.kvah else np.nan) for r in pf_month.itertuples()))
    billing_pf = total / float(kvah.sum()) if kvah.sum() else None
    share_at_pf = cfg.tariff.pf_penalty_share(billing_pf) if billing_pf is not None else None
    deficit = (round((cfg.tariff.pf_penalty_below - billing_pf) / 0.01, 1)
               if billing_pf is not None and cfg.tariff.pf_penalty_below and billing_pf < cfg.tariff.pf_penalty_below else 0.0)
    rule_text = (f"PF {billing_pf:.3f}: {deficit:g} points below {cfg.tariff.pf_penalty_below:.2f} x "
                 f"{(share_at_pf / deficit if deficit else 0):.1%} = {share_at_pf:.2%} of consumption charges "
                 "(T.O. 6 of 2025 para 3.1.1.6 tiers)" if billing_pf is not None and cfg.tariff.pf_penalty_below
                 else "No PF rule in this tariff")
    month = df.index.strftime("%Y-%m")
    monthly = pd.DataFrame({"kw": kw, "kva": kva, "kwh": p}, index=month).groupby(level=0).agg(
        max_kw=("kw", "max"), max_kva=("kva", "max"), kwh=("kwh", "sum"))
    expected = int((df.index[-1] - df.index[0]).total_seconds() / (minutes * 60)) + 1
    weekday = df.index.day_of_week < 5
    night = df.index.hour < 5  # Assumption: night is [00:00,05:00).
    shift = (df.index.hour >= cfg.plant.shift_start_hour) & (df.index.hour < cfg.plant.shift_end_hour)
    nonproduction = ~weekday | ~shift
    floor = float(np.quantile(kw, .1))
    always_on = float(np.maximum(kw - floor, 0)[nonproduction].sum() * hours)

    def median(mask):
        return float(np.median(kw[mask])) if mask.any() else None

    profiles = []
    for hour in range(24):
        mask = df.index.hour == hour
        profiles.append({"hour": hour,
                         "weekday_kw": float(kw[mask & weekday].mean()) if (mask & weekday).any() else None,
                         "weekend_kw": float(kw[mask & ~weekday].mean()) if (mask & ~weekday).any() else None})
    counts = df.load_type.value_counts()
    mix = {str(k): {"intervals": int(v), "minutes": float(v * minutes), "share": float(v / len(df))}
           for k, v in counts.items()}
    return {
        "provenance": "measured",
        "dataset": {"rows": len(df), "start": df.index[0].isoformat(),
                    "end": (df.index[-1] + pd.Timedelta(minutes=minutes)).isoformat(),
                    "interval_min": minutes, "total_mwh": total / 1000,
                    "completeness": len(df) / expected, "missing_blocks": expected - len(df),
                    "annualisation_factor": annual},
        "power_factor": {"energy_weighted_pf": total / float(kvah.sum()) if kvah.sum() else None,
                         "kwh_weighted_interval_pf": float(np.dot(p, pf) / total) if total else None,
                         "share_below_0_90": float((pf < .9).mean()),
                         "share_below_0_95": float((pf < .95).mean()),
                         "kvah": float(kvah.sum()),
                         "kvah_penalty_rs_yr": float(np.dot(kvah - p / .99, rates) * annual),
                         "kvah_penalty_basis": "What kVAh billing would add versus PF 0.99 at the configured rates (illustrative).",
                         "pf_penalty_rs_yr": pf_penalty * annual,
                         "pf_penalty_basis": f"{cfg.tariff.name} PF rule on each month's PF; observed months, annualised.",
                         "pf_penalty_share_at_billing_pf": share_at_pf,
                         "pf_penalty_rule_text": rule_text,
                         "reference_pf": .99},
        "tod": {"peak_kwh_share": float(p[peak].sum() / total) if total else 0.0,
                "shift_10pct_saving_rs_yr": .1 * shift_value,
                "shift_25pct_saving_rs_yr": .25 * shift_value},
        "demand": {"monthly_max_kw": {str(k): float(v) for k, v in monthly.max_kw.items()},
                   "monthly_max_kva": {str(k): float(v) for k, v in monthly.max_kva.items()},
                   "load_factor": total / (len(df) * hours * float(kw.max())) if kw.max() else 0.0,
                   "demand_charge_rs": demand_charge_rs(monthly.max_kva, cfg.tariff)},
        "idle_baseload": {"night_median_kw": median(night), "weekend_median_kw": median(~weekday),
                          "weekday_shift_median_kw": median(weekday & shift), "floor_p10_kw": floor,
                          "always_on_kwh_yr": always_on * annual,
                          "always_on_share": always_on / total if total else 0.0},
        "load_type_mix": mix,
        "series": {"daily_profiles": profiles,
                   "monthly_kwh": [{"month": str(k), "kwh": float(v)} for k, v in monthly.kwh.items()]},
        "assumptions": [
            "Measured Korean steel-plant data; Indian ToD/kVAh/demand costs are illustrative tariff counterfactuals, not actual bills.",
            "No production variable was available in the dataset; the daily M&V fit's CV(RMSE) is the training (in-sample) value.",
            f"PF counterfactual: {rule_text}.",
            "Net reactive block energy = lag minus lead. Apparent energy = hypot(kWh, net kvarh); sub-block timing is unavailable.",
            "Energy-weighted billing PF is total kWh / total kVAh; arithmetic kWh-weighted interval PF is reported separately.",
            f"Shifting moves peak-band energy to the {target_band}-band rate of {cfg.tariff.name} and assumes feasible rescheduling; no demand or production effect claimed.",
            "Demand charge uses observed monthly maximum kVA; no DISCOM contract minimum, ratchet or taxes are modelled.",
            "Night [00,05), weekends and configured off-shift hours are heuristic non-production periods; always-on above global p10 is not verified avoidable waste.",
            "Partial-sample energy/costs annualised by 8760/observed block-hours. Monthly demand charges are for observed months, not annualised.",
            "UCI PF percentages are converted to fractions; diagnostics reconstruct PF from active and net reactive energy."]}


UCI_TRAIN_DAYS = 270
UCI_FIT_WORDING = ("No production variable was available in the dataset, so the daily model uses weekday and "
                   "load-type minutes only; without production data the Korean fit missed our criterion.")


def uci_mv(df: pd.DataFrame | None = None, cfg: PlantConfig = DEFAULT, train_days: int = UCI_TRAIN_DAYS) -> dict:
    """Daily M&V fit on the UCI data with a chronological holdout (no savings claim).

    Features: weekday plus each load-type minute column that keeps the design
    full rank (Light_Load omitted: minutes sum to 1440). Fit on the first
    ``train_days`` days; the rest are the held-out test. The reported CV(RMSE)
    is the training (in-sample) value; the holdout CV is out-of-sample.
    """
    from dataclasses import asdict
    from .mv import chronological_holdout, fit_baseline, verify_savings
    df = load_uci_steel() if df is None else df
    ud = uci_daily(df)
    features = ["weekday"]
    for candidate in [c for c in ud if c.endswith("_minutes") and not c.startswith("Light")]:
        x = np.column_stack([np.ones(train_days), ud.iloc[:train_days][[*features, candidate]].to_numpy(float)])
        if np.linalg.matrix_rank(x) == x.shape[1]:
            features.append(candidate)
    model = fit_baseline(ud.iloc[:train_days], features=features, try_extra=())
    verified = verify_savings(model, ud.iloc[train_days:], cfg.tariff.energy_rs_per_unit)
    holdout = chronological_holdout(ud, features=features, test_days=len(ud) - train_days)
    holdout["provenance"] = "measured"
    return {**asdict(model), "verified": verified, "holdout": holdout, "provenance": "measured",
            "wording": UCI_FIT_WORDING,
            "cv_rmse_label": f"Training CV(RMSE) {model.cv_rmse:.1%} (in-sample, first {train_days} days)",
            "note": (f"Chronological first {train_days} days fitted; remaining days evaluated. "
                     "No intervention or causal savings claim.")}


def uci_daily(df: pd.DataFrame) -> pd.DataFrame:
    """Daily M&V hook: energy, weekday and minutes per observed load type.

    No production tonnage is invented; an M&V caller must select appropriate
    covariates for this dataset. Load-type minute columns use source label names.
    """
    minutes = _interval(df)
    day = df.index.normalize()
    daily = df[["kwh", "kvarh_lag"]].groupby(day).sum(min_count=1)
    daily["date"] = daily.index.date
    daily["weekday"] = daily.index.day_of_week < 5
    for kind in sorted(df.load_type.unique()):
        daily[f"{kind}_minutes"] = (df.load_type == kind).groupby(day).sum() * minutes
    daily.attrs["provenance"] = "measured"
    return daily.reset_index(drop=True)


def load_survey(path: str | Path, mapping: dict, tz: str = "Asia/Kolkata",
                interval_min: int | None = None) -> pd.DataFrame:
    """Import interval energies, mapping canonical names to source CSV columns.

    Required keys: timestamp, kwh; optional: kvarh (signed), kvah. Input labels
    are assumed block STARTS; caller must shift end-labelled DISCOM exports
    before use. kW/kvar/kVA = block energy * 60/interval_min. Missing blocks
    remain NaN on a regular index and are listed in attrs['gaps']. With kVAh
    only, reactive magnitude is inferred (lag/lead sign unknown). No reactive
    channel gives missing kvar, not an assumed unity PF. No energy imputation.
    """
    raw = pd.read_csv(path)
    if not {"timestamp", "kwh"} <= mapping.keys():
        raise ValueError("mapping requires canonical timestamp and kwh keys")
    labels = raw[mapping["timestamp"]].astype(str)
    # ISO dates are year-first; otherwise assume common Indian day-first dates.
    iso = labels.str.match(r"^\d{4}-\d{2}-\d{2}").all()
    parsed = pd.DatetimeIndex(pd.to_datetime(labels, format="mixed", dayfirst=not iso), name="ts")
    index = parsed.tz_localize(tz, ambiguous="raise", nonexistent="raise") if parsed.tz is None else parsed.tz_convert(tz)
    if index.has_duplicates:
        raise ValueError("duplicate survey timestamps")
    energies = pd.DataFrame({k: pd.to_numeric(raw[v], errors="raise").to_numpy()
                             for k, v in mapping.items() if k in ("kwh", "kvah", "kvarh")}, index=index).sort_index()
    if interval_min is None:
        interval_min = int(_interval(energies))
    if interval_min not in (15, 30):
        raise ValueError("interval_min must be 15 or 30")
    if energies.empty or energies.index.hasnans:
        raise ValueError("survey requires valid timestamped rows")
    full = pd.date_range(energies.index[0], energies.index[-1], freq=f"{interval_min}min", name="ts")
    if not energies.index.isin(full).all() or ((energies.index.minute % interval_min) != 0).any() or (energies.index.second != 0).any():
        raise ValueError("survey timestamps are not aligned to the chosen block interval")
    for col in energies:
        values = energies[col].to_numpy(float)
        if not np.isfinite(values).all() or (col != "kvarh" and (values < 0).any()):
            raise ValueError("survey energies must be finite; active/apparent energy nonnegative")
    if "kvah" in energies and (energies.kvah + 1e-9 < energies.kwh).any():
        raise ValueError("kVAh cannot be less than kWh")
    gap_index = full.difference(energies.index)
    energies = energies.reindex(full)
    out = pd.DataFrame({"incomer_kw": energies.kwh * 60 / interval_min}, index=full)
    if "kvarh" in energies:
        out["incomer_kvar"] = energies.kvarh * 60 / interval_min
    elif "kvah" in energies:
        out["incomer_kvar"] = np.sqrt((energies.kvah ** 2 - energies.kwh ** 2).clip(lower=0)) * 60 / interval_min
    else:
        out["incomer_kvar"] = np.nan
    if "kvah" in energies:
        out["incomer_kva"] = energies.kvah * 60 / interval_min
    out.attrs.update(provenance="measured", interval_min=interval_min,
                     gaps=[t.isoformat() for t in gap_index], gap_count=len(gap_index),
                     gaps_filled=0,
                     completeness=(len(full) - len(gap_index)) / len(full),
                     timestamp_convention="assumed left-labelled block starts; shift end labels before import",
                     reactive_sign="supplied signed kvarh" if "kvarh" in energies else "unknown magnitude" if "kvah" in energies else "not measured")
    return out
