"""Whole-facility Option C regression and adjusted-baseline savings estimates.

Fit statistics and uncertainty follow the supplied ASHRAE Guideline 14 method.
They quantify regression error; non-routine adjustments and meter uncertainty
require a site-specific M&V plan and are not inferred by this module.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Sequence

import numpy as np
import pandas as pd
from scipy.stats import t as student_t

# Fractions, not percentage points. Daily is interpolated between the published
# hourly and monthly guidance; it is a project acceptance criterion.
ASHRAE_LIMITS = {"monthly": (0.15, 0.05), "hourly": (0.30, 0.10), "daily": (0.25, 0.10)}
# Assumption: the common regression rule of thumb; an optional driver with a
# higher variance inflation factor is too collinear to identify.
VIF_MAX = 10.0
# Assumptions: a day enters the baseline fit or the reporting period only with no
# unresolved incomer minutes after short-gap interpolation (unless a cumulative
# register reconciles it), and at least 95% raw observed incomer minutes.
COVERAGE_MIN = 0.95
# Production days must also explain their furnace energy with detected heats
# (a meter gap inside a heat drops that heat) and have an accepted weight for
# every detected heat (or a reconciled total tapped weight covering the day).
HEAT_ENERGY_MIN = 0.97
HEAT_LOG_MIN = 1.0
MIN_BASELINE_DAYS = 6
MIN_REPORTING_DAYS = 1
FIT_LABEL = "Meets prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)"
FIT_FAIL_LABEL = "Does not meet prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)"


EXCLUSION_CHECKS = {"meter_coverage": "meter", "nonpositive_kwh": "meter", "no_heats_detected": "heat-data",
                    "no_tonnage": "heat-data", "no_furnace_energy": "heat-data", "heat_energy_gap": "heat-data",
                    "heat_log_gap": "heat-data"}


def coverage_gate(daily: pd.DataFrame, min_coverage: float = COVERAGE_MIN, *,
                  unresolved_min: dict | pd.Series | None = None) -> tuple[pd.Series, list[dict]]:
    """Mask of usable complete days and the excluded days with their reason.

    Meter checks (any day): any unresolved incomer minutes after <=5 min
    internal interpolation (from column ``unresolved_incomer_min``, argument
    ``unresolved_min``, or ``daily.attrs["unresolved_incomer_min"]``) unless
    ``register_reconciled`` is True; incomer coverage below ``min_coverage``;
    daily kWh missing, non-finite or not positive (cannot be valued). Heat-data
    checks (production days; production status comes from the calendar and heat
    log, see ``aggregate.daily_summary``): no detected heats; tonnes not
    positive and finite; furnace kWh missing or not positive; detected heats
    explaining less than ``HEAT_ENERGY_MIN`` of furnace kWh (a gap dropped a
    heat); any detected heat lacking an accepted weight unless
    ``total_tapped_reconciled`` is True. Non-finite shares fail the check
    instead of passing it. Each exclusion has ``code``, ``check`` and ``phase``
    so callers can count them (``exclusion_summary``).
    """
    if daily.empty:
        return pd.Series(dtype=bool), []
    ones = pd.Series(1.0, index=daily.index)
    num = lambda col, default: pd.to_numeric(daily[col], errors="coerce").astype(float) if col in daily else default
    coverage = num("coverage", ones)
    production = daily["production_day"].astype(bool) if "production_day" in daily else pd.Series(False, index=daily.index)
    liquid = num("liquid_t", ones * 0)
    reconciled_meter = (daily["register_reconciled"].fillna(False).astype(bool)
                        if "register_reconciled" in daily else pd.Series(False, index=daily.index))
    reconciled_weight = (daily["total_tapped_reconciled"].fillna(False).astype(bool)
                         if "total_tapped_reconciled" in daily else pd.Series(False, index=daily.index))
    unres_series = None
    if "unresolved_incomer_min" in daily:
        unres_series = pd.to_numeric(daily["unresolved_incomer_min"], errors="coerce")
    elif unresolved_min is not None:
        if isinstance(unresolved_min, pd.Series) and len(unresolved_min) == len(daily) and unresolved_min.index.equals(daily.index):
            unres_series = pd.to_numeric(unresolved_min, errors="coerce")
        elif "date" in daily:
            lookup = dict(unresolved_min)
            unres_series = pd.to_numeric(daily["date"].map(lambda d: lookup.get(d, lookup.get(str(d), np.nan))), errors="coerce")
    elif "date" in daily and isinstance(daily.attrs.get("unresolved_incomer_min"), dict):
        lookup = daily.attrs["unresolved_incomer_min"]
        if lookup:
            unres_series = pd.to_numeric(daily["date"].map(lambda d: lookup.get(d, lookup.get(str(d), np.nan))), errors="coerce")
    reasons = pd.Series([None] * len(daily), index=daily.index, dtype=object)
    codes = pd.Series([None] * len(daily), index=daily.index, dtype=object)

    def mark(mask, code, texts):
        mask = mask & reasons.isna()
        if mask.any():
            values = list(texts(mask)) if callable(texts) else [texts] * int(mask.sum())
            reasons[mask] = values
            codes[mask] = code
    if unres_series is not None:
        bad_unres = ~reconciled_meter & (~np.isfinite(unres_series) | (unres_series > 0))
        mark(bad_unres, "meter_coverage",
             lambda m: [
                 f"{int(v)} unresolved incomer minute{'s' if int(v) != 1 else ''} after short-gap interpolation"
                 if np.isfinite(v) else "unresolved incomer minutes unknown"
                 for v in unres_series[m]
             ])
    mark(~reconciled_meter & ~(coverage >= min_coverage), "meter_coverage",
         lambda m: [f"meter coverage {float(c):.1%} < {min_coverage:.0%}" for c in coverage[m]])
    if "kwh" in daily:
        kwh = num("kwh", ones)
        mark(~(kwh > 0) | ~np.isfinite(kwh), "nonpositive_kwh", "daily kWh missing or not positive (cannot be valued)")
    if "heats" in daily:
        heats = num("heats", ones)
        mark(production & ~(heats > 0), "no_heats_detected",
             "production day with no detected heats (meter or detector loss)")
    mark(production & (~np.isfinite(liquid) | ~(liquid > 0)), "no_tonnage",
         "production day without positive matched tonnage")
    if "heat_kwh" in daily and "kwh_furnace" in daily:
        furnace = num("kwh_furnace", ones)
        mark(production & (~np.isfinite(furnace) | ~(furnace > 0)), "no_furnace_energy",
             "production day without furnace energy")
        share = num("heat_kwh", ones) / furnace.where(furnace > 0)
        mark(production & ~(share >= HEAT_ENERGY_MIN), "heat_energy_gap",
             lambda m: [f"detected heats explain {float(v):.1%} of furnace kWh (meter gap inside a heat)" for v in share[m]])
    if "heats_matched" in daily and "heats" in daily:
        heats = num("heats", ones)
        matched = num("heats_matched", ones)
        missing_weights = ~np.isfinite(matched) | ~np.isfinite(heats) | (heats <= 0) | (matched != heats)
        mark(production & ~reconciled_weight & missing_weights, "heat_log_gap",
             lambda m: [
                 f"{int(round(h - mt))} of {int(round(h))} heat{'s' if int(round(h)) != 1 else ''} {'has' if int(round(h - mt)) == 1 else 'have'} no accepted weight"
                 if np.isfinite(mt) and np.isfinite(h) and h > 0 and 0 <= mt < h
                 else "heat weight coverage incomplete or non-finite"
                 for mt, h in zip(matched[m], heats[m])
             ])
    excluded = [{"date": str(daily.at[i, "date"]) if "date" in daily else str(i), "reason": reasons[i],
                 "code": codes[i], "check": EXCLUSION_CHECKS[codes[i]],
                 "phase": str(daily.at[i, "phase"]) if "phase" in daily and pd.notna(daily.at[i, "phase"]) else None}
                for i in daily.index[reasons.notna()]]
    return reasons.isna(), excluded


def exclusion_summary(excluded: list[dict]) -> dict:
    """Counts by phase, reason and check, plus the UI sentence."""
    by_phase, by_code, by_check = {}, {}, {}
    for e in excluded:
        by_phase[e.get("phase") or "unknown"] = by_phase.get(e.get("phase") or "unknown", 0) + 1
        by_code[e.get("code") or "other"] = by_code.get(e.get("code") or "other", 0) + 1
        by_check[e.get("check") or "other"] = by_check.get(e.get("check") or "other", 0) + 1
    n, reporting = len(excluded), by_phase.get("reporting", 0)
    text = (f"{n} day{'s' if n != 1 else ''} excluded by meter or heat-data checks ({reporting} in reporting)"
            if n else "No days excluded by meter or heat-data checks")
    return {"total": n, "by_phase": by_phase, "by_reason": by_code, "by_check": by_check, "text": text}


@dataclass
class BaselineModel:
    target: str
    features: list[str]
    coef: dict[str, float]
    intercept: float
    n: int
    p: int
    r2: float
    adj_r2: float
    cv_rmse: float
    nmbe: float
    rmse: float
    rho: float
    n_effective: float
    t_stat_90: float
    ashrae: dict
    resolution: str
    vif: dict = field(default_factory=dict)        # every selected driver against the others
    lag1_pairs: int = 0                            # calendar-adjacent residual pairs used for rho
    rho_method: str = ""


def _numeric(df: pd.DataFrame, columns: Sequence[str]) -> np.ndarray:
    missing = [column for column in columns if column not in df]
    if missing:
        raise ValueError(f"Missing columns: {', '.join(missing)}")
    try:
        values = df[list(columns)].to_numpy(dtype=float)
    except (ValueError, TypeError) as exc:
        raise ValueError("Model inputs must be numeric (bools are accepted as 0/1)") from exc
    if not np.isfinite(values).all():
        raise ValueError("Model inputs must contain only finite values; select complete points explicitly")
    return values


def _vif(df: pd.DataFrame, features: list[str], name: str) -> float:
    """Variance inflation factor of one feature against the others (+ intercept)."""
    others = [f for f in features if f != name]
    x = np.column_stack([np.ones(len(df)), _numeric(df, others)])
    y = _numeric(df, [name]).ravel()
    coef, _, _, _ = np.linalg.lstsq(x, y, rcond=None)
    residual = y - x @ coef
    sst = float(np.sum((y - y.mean()) ** 2))
    if sst == 0:
        return float("inf")
    r2 = 1 - float(residual @ residual) / sst
    return float("inf") if r2 >= 1 - 1e-12 else 1 / (1 - r2)


def _ols(df: pd.DataFrame, target: str, features: list[str]) -> tuple:
    x = np.column_stack([np.ones(len(df)), _numeric(df, features)])
    y = _numeric(df, [target]).ravel()
    n, p = x.shape  # p includes the intercept: the residual degrees of freedom are n-p.
    if n <= p:
        raise ValueError(f"Too few points: need more than {p} observations for {p} fitted parameters")
    if np.linalg.matrix_rank(x) < p:
        raise ValueError("Constant or collinear features make the baseline rank deficient")
    if y.mean() <= 0:
        raise ValueError("Mean baseline target must be positive for CV(RMSE) and NMBE")
    coef, _, _, _ = np.linalg.lstsq(x, y, rcond=None)
    residual = y - x @ coef
    sse = float(residual @ residual)
    sst = float(np.sum((y - y.mean()) ** 2))
    # A constant target has no defined R². Reject it instead of inventing a score.
    if sst <= np.finfo(float).eps * max(1, float(y @ y)):
        raise ValueError("Constant target has undefined R²")
    r2 = 1 - sse / sst
    adjusted = 1 - (sse / (n - p)) / (sst / (n - 1))
    return coef, residual, y, p, r2, adjusted


def fit_baseline(df: pd.DataFrame, target: str = "kwh",
                 features: Sequence[str] = ("liquid_t", "production_day"),
                 mask: pd.Series | None = None, resolution: str = "daily",
                 try_extra: Sequence[str] = ("heats",)) -> BaselineModel:
    """OLS with an intercept; add an optional feature only if adjusted R² improves,
    its VIF is below VIF_MAX and no existing coefficient changes sign.

    CV(RMSE)=sqrt(SSE/(n-p))/mean(y); NMBE=sum(y-yhat)/((n-p)mean(y)).
    Both are fractions. p counts all fitted coefficients including the intercept.
    Lag-1 residual Pearson correlation uses calendar-adjacent pairs only when a
    ``date`` column is present (a gap between two kept days is not a pair);
    without dates, consecutive rows are assumed adjacent. ``vif`` lists every
    selected driver's variance inflation factor.
    """
    if resolution not in ASHRAE_LIMITS:
        raise ValueError("resolution must be daily, hourly or monthly")
    if len(set(features)) != len(features) or target in features:
        raise ValueError("Features must be unique and cannot include the target")
    try:
        frame = df.loc[mask].copy() if mask is not None else df.copy()
    except (ValueError, KeyError, pd.errors.IndexingError) as exc:
        raise ValueError("mask must align with the baseline DataFrame") from exc
    if "date" in frame:
        frame = frame.sort_values("date", kind="stable")
    chosen = list(features)
    fit = _ols(frame, target, chosen)
    for extra in try_extra:
        if extra not in frame or extra in chosen or extra == target:
            continue
        # Collinear optional predictors (e.g. heats proportional to tonnes) are
        # unidentifiable; missing/non-finite optional data remain explicit errors.
        _numeric(frame, [extra])
        x = np.column_stack([np.ones(len(frame)), _numeric(frame, [*chosen, extra])])
        if x.shape[0] <= x.shape[1] or np.linalg.matrix_rank(x) < x.shape[1]:
            continue
        candidate = _ols(frame, target, [*chosen, extra])
        # Adjusted R² alone happily admits a near-duplicate driver (heats ≈ tonnes
        # / 1.45) whose coefficients then trade off, e.g. a negative kWh per tonne.
        # An auditor would reject that model, so require a well-identified driver
        # and unchanged coefficient signs as well.
        signs_kept = bool(np.all(np.sign(candidate[0][1:len(chosen) + 1]) == np.sign(fit[0][1:])))
        if candidate[-1] > fit[-1] + 1e-12 and signs_kept and _vif(frame, [*chosen, extra], extra) < VIF_MAX:
            chosen.append(extra)
            fit = candidate
    coef, residual, y, p, r2, adjusted = fit
    n = len(frame)
    rmse = float(np.sqrt(residual @ residual / (n - p)))
    cv = rmse / float(y.mean())
    nmbe = float(residual.sum() / ((n - p) * y.mean()))
    # Lag-1 pairs: calendar-adjacent days only when dates are present (a dropped
    # day breaks the pair); otherwise consecutive rows are assumed adjacent.
    if "date" in frame:
        days = pd.to_datetime(pd.Series(frame["date"].to_numpy())).to_numpy()
        adjacent = np.flatnonzero(np.diff(days) == np.timedelta64(1, "D"))
        method = "calendar-adjacent days"
    else:
        adjacent = np.arange(n - 1)
        method = "consecutive rows (no dates)"
    first, second = residual[adjacent], residual[adjacent + 1]
    # Exact fits have roundoff residuals, not identifiable serial correlation.
    if rmse < np.finfo(float).eps ** 0.5 * float(y.mean()) or len(adjacent) < 3:
        rho = 0.0
    elif np.std(first) == 0 or np.std(second) == 0:
        rho = 0.0
    else:
        rho = float(np.clip(np.corrcoef(first, second)[0, 1], -1 + 1e-9, 1 - 1e-9))
    vif = ({name: _vif(frame, chosen, name) for name in chosen} if len(chosen) > 1 else {chosen[0]: 1.0})
    effective = n * (1 - rho) / (1 + rho)
    # Student t is two-sided 90%. A one-df floor is conservative when the
    # effective sample is smaller than the model dimension; disclose n_effective.
    t90 = float(student_t.ppf(0.95, max(1.0, effective - p)))
    cv_limit, nmbe_limit = ASHRAE_LIMITS[resolution]
    ok = bool(cv <= cv_limit) and bool(abs(nmbe) <= nmbe_limit)
    label = (FIT_LABEL if ok else FIT_FAIL_LABEL) if resolution == "daily" else (
        f"{'Meets' if ok else 'Does not meet'} prototype {resolution} fit criteria (CV(RMSE) ≤ {cv_limit:.0%}, NMBE ±{nmbe_limit:.0%})")
    ashrae = {"cv_rmse_ok": bool(cv <= cv_limit), "nmbe_ok": bool(abs(nmbe) <= nmbe_limit),
              "limits": {"cv_rmse": cv_limit, "nmbe": nmbe_limit}, "resolution": resolution,
              "label": label, "criteria": "project prototype criteria; not a claim of compliance with an edition of ASHRAE Guideline 14"}
    return BaselineModel(target, chosen, dict(zip(chosen, map(float, coef[1:]))), float(coef[0]),
                         n, p, float(r2), float(adjusted), cv, nmbe, rmse, rho, effective, t90,
                         ashrae, resolution, vif, int(len(adjacent)), method)


def predict(model: BaselineModel, df: pd.DataFrame) -> pd.Series:
    """Adjusted baseline at the reporting period's actual independent variables."""
    x = _numeric(df, model.features)
    values = model.intercept + x @ np.array([model.coef[name] for name in model.features])
    return pd.Series(values, index=df.index, name="baseline")


def verify_savings(model: BaselineModel, reporting: pd.DataFrame,
                   rate_rs_per_kwh: float | pd.Series, date_col: str = "date") -> dict:
    """Avoided energy and two-sided 90% regression uncertainty.

    ASHRAE G14 fractional savings uncertainty, autocorrelated form:
    ΔE/E = 1.26*t*CV*sqrt[(n/n′)*(1+2/n′)*(1/m)] / |F|,
    n′=n*(1-rho)/(1+rho), F=avoided energy / adjusted-baseline energy.
    For cumulative k points, absolute uncertainty is the reporting mean adjusted
    baseline times 1.26*t*CV*sqrt[(n/n′)*(1+2/n′)*k]. Thus bands grow as sqrt(k),
    rather than adding the final uncertainty at every point. This assumes a
    stationary residual variance, regular observations and no non-routine change.
    Rates are effective Rs/kWh (including PF/ToD if applicable), not Rs/kVAh.
    """
    if reporting.empty:
        raise ValueError("Reporting period must contain at least one point")
    if date_col not in reporting:
        raise ValueError(f"Missing date column: {date_col}")
    order = reporting[date_col].sort_values(kind="stable").index
    if not reporting.index.is_unique:
        raise ValueError("Reporting index must be unique for rate alignment")
    frame = reporting.loc[order]
    baseline = predict(model, frame).to_numpy()
    actual = _numeric(frame, [model.target]).ravel()
    if baseline.sum() <= 0:
        raise ValueError("Adjusted-baseline total must be positive")
    if (actual <= 0).any():
        raise ValueError("Reporting days with non-positive kWh cannot be valued; exclude them first (coverage_gate)")
    if isinstance(rate_rs_per_kwh, pd.Series):
        if not rate_rs_per_kwh.index.is_unique:
            raise ValueError("Rate Series index must be unique")
        rates = rate_rs_per_kwh.reindex(frame.index).to_numpy(dtype=float)
    else:
        rates = np.full(len(frame), float(rate_rs_per_kwh))
    if not np.isfinite(rates).all() or (rates < 0).any():
        raise ValueError("Rates must be finite, non-negative and aligned to reporting points")
    saving = baseline - actual
    avoided = float(saving.sum())
    fraction = avoided / float(baseline.sum())
    coefficient = 1.26 * model.t_stat_90 * model.cv_rmse * np.sqrt(
        model.n / model.n_effective * (1 + 2 / model.n_effective))
    cumulative_uncertainty = baseline.mean() * coefficient * np.sqrt(np.arange(1, len(frame) + 1))
    absolute = float(cumulative_uncertainty[-1])
    fractional = absolute / abs(avoided) if avoided != 0 else (0.0 if absolute == 0 else float("inf"))
    cumulative = np.cumsum(saving)
    provenance = reporting.attrs.get("provenance", "simulated")
    if "provenance" in frame:
        sources = frame["provenance"].dropna().unique()
        if len(sources) > 1:
            raise ValueError("Verify reporting periods with a single provenance at a time")
        if len(sources) == 1:
            provenance = sources[0]
    def iso(value):
        return value.isoformat() if hasattr(value, "isoformat") else str(value)

    series = [{"date": iso(day), "baseline": float(b), "actual": float(a), "saving": float(s),
               "cum_saving": float(c), "cum_lo": float(c - u), "cum_hi": float(c + u)}
              for day, b, a, s, c, u in zip(frame[date_col], baseline, actual, saving, cumulative,
                                           cumulative_uncertainty)]
    return {"avoided_kwh": avoided, "avoided_pct": fraction, "avoided_rs": float(saving @ rates),
            "fractional_uncertainty_90": fractional, "absolute_uncertainty_kwh_90": absolute,
            "meets_50pct_rule": bool(avoided > 0 and fractional < 0.5),
            # The band is on kWh only; rupees get no relative band (rates vary by day).
            "kwh_band_90": {"absolute_kwh": absolute, "relative": fractional},
            "kwh_range_90": {"low": avoided - absolute, "high": avoided + absolute},
            "days": len(frame), "uncertainty_basis": "90% regression-only band on avoided kWh; no rupee band",
            "series": series, "model": asdict(model), "provenance": provenance}


def chronological_holdout(df: pd.DataFrame, target: str = "kwh", features: Sequence[str] | None = None,
                          test_days: int | None = None, test_share: float = 0.25,
                          mask: pd.Series | None = None) -> dict:
    """Fit on the earlier part, test on the later part (out-of-sample check).

    Out-of-sample CV = sqrt(mean((actual - predicted)^2)) / mean(actual) over the
    test days; bias = sum(actual - predicted) / sum(actual). The training CV(RMSE)
    uses n - p degrees of freedom (``fit_baseline``) and is reported beside it.
    """
    frame = df.loc[mask].copy() if mask is not None else df.copy()
    if "date" in frame:
        frame = frame.sort_values("date", kind="stable")
    n = len(frame)
    test = int(test_days) if test_days is not None else max(1, int(round(n * test_share)))
    train = n - test
    out = {"status": "insufficient_data", "train_days": train, "test_days": test, "provenance": "simulated"}
    if test < 1 or train < 1:
        out["reason"] = "Not enough days for a chronological split"
        return out
    try:
        model = fit_baseline(frame.iloc[:train], target=target,
                             features=tuple(features) if features is not None else ("liquid_t", "production_day"),
                             try_extra=())
        actual = _numeric(frame.iloc[train:], [target]).ravel()
        predicted = predict(model, frame.iloc[train:]).to_numpy()
    except ValueError as exc:
        out["reason"] = str(exc)
        return out
    error = actual - predicted
    when = (lambda i: str(frame["date"].iloc[i])) if "date" in frame else (lambda i: str(frame.index[i]))
    out.update(status="ok", features=list(model.features), training_cv_rmse=model.cv_rmse,
               out_of_sample_cv=float(np.sqrt(np.mean(error ** 2)) / actual.mean()),
               out_of_sample_bias=float(error.sum() / actual.sum()),
               train_period={"start": when(0), "end": when(train - 1)},
               test_period={"start": when(train), "end": when(n - 1)},
               formulas={"out_of_sample_cv": "sqrt(mean((actual - predicted)^2)) / mean(actual)",
                         "out_of_sample_bias": "sum(actual - predicted) / sum(actual)",
                         "training_cv_rmse": "sqrt(SSE / (n - p)) / mean(actual), in-sample"})
    return out


def gated_savings(daily: pd.DataFrame, rate_rs_per_kwh: float | pd.Series | None = None,
                  cutoff=None, holdout: bool = True) -> dict:
    """The guarded M&V path: gate, fit and verify, never an exception or NaN.

    Days on or after ``cutoff`` (a date) are dropped (partial day). Excluded days
    are counted by phase and reason. Status is "ok" or "insufficient_data" with
    a reason. The default rate is each reporting day's energy charge per kWh.
    """
    frame = daily.copy()
    if cutoff is not None and "date" in frame:
        frame = frame.loc[pd.to_datetime(frame.date) < pd.Timestamp(cutoff)]
    mask, excluded = coverage_gate(frame)
    usable = frame.loc[mask] if len(frame) else frame
    phase = usable["phase"] if "phase" in usable else pd.Series(dtype=object)
    baseline, report = usable.loc[phase == "baseline"], usable.loc[phase == "reporting"]

    def period(f):
        return {"start": str(f.date.min()) if len(f) else None, "end": str(f.date.max()) if len(f) else None,
                "days": int(len(f))}
    out = {"status": "insufficient_data", "reason": None, "excluded_days": excluded,
           "exclusions": exclusion_summary(excluded), "baseline_period": period(baseline),
           "reporting_period": period(report), "model": None, "verified": {}, "holdout": None,
           "kwh_band_90": None, "kwh_range_90": None, "provenance": "simulated"}
    production = baseline.production_day.astype(bool) if "production_day" in baseline else pd.Series(dtype=bool)
    if len(baseline) < MIN_BASELINE_DAYS or production.nunique() < 2:
        out["reason"] = f"Fewer than {MIN_BASELINE_DAYS} usable baseline days with both production and idle days"
        return out
    try:
        model = fit_baseline(baseline)
    except ValueError as exc:
        out["reason"] = f"Baseline fit failed: {exc}"
        return out
    out["model"] = asdict(model)
    if holdout:
        out["holdout"] = chronological_holdout(baseline, features=model.features)
    if len(report) < MIN_REPORTING_DAYS:
        out["reason"] = "No complete reporting-period day with enough data yet"
        return out
    rate = (report.cost_rs / report.kwh) if rate_rs_per_kwh is None and "cost_rs" in report else rate_rs_per_kwh
    if rate is None:
        rate = 0.0
    try:
        verified = verify_savings(model, report, rate)
    except ValueError as exc:
        out["reason"] = f"Verification failed: {exc}"
        return out
    if not np.isfinite([verified["avoided_kwh"], verified["absolute_uncertainty_kwh_90"]]).all():
        out["reason"] = "Verification produced a non-finite result"
        return out
    out.update(status="ok", verified=verified, kwh_band_90=verified["kwh_band_90"],
               kwh_range_90=verified["kwh_range_90"])
    return out
