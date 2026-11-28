"""Whole-facility Option C regression and adjusted-baseline savings estimates.

Fit statistics and uncertainty follow the supplied ASHRAE Guideline 14 method.
They quantify regression error; non-routine adjustments and meter uncertainty
require a site-specific M&V plan and are not inferred by this module.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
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
# Assumptions: a day enters the baseline fit or the reporting period only with at
# least 95% of its incomer minutes; fewer usable days than this is insufficient data.
COVERAGE_MIN = 0.95
# Production days must also explain their furnace energy with detected heats
# (a meter gap inside a heat drops that heat) and have tonnes for most heats.
HEAT_ENERGY_MIN = 0.97
HEAT_LOG_MIN = 0.90
MIN_BASELINE_DAYS = 6
MIN_REPORTING_DAYS = 1
FIT_LABEL = "Meets prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)"
FIT_FAIL_LABEL = "Does not meet prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)"


def coverage_gate(daily: pd.DataFrame, min_coverage: float = COVERAGE_MIN) -> tuple[pd.Series, list[dict]]:
    """Mask of usable complete days and the excluded days with their reason.

    A day is excluded when its incomer coverage is below ``min_coverage``; or,
    on a production day, when no tonnage was matched, when detected heats explain
    less than ``HEAT_ENERGY_MIN`` of furnace kWh (a gap dropped a heat), or when
    fewer than ``HEAT_LOG_MIN`` of heats have a logged tonnage.
    """
    if daily.empty:
        return pd.Series(dtype=bool), []
    ones = pd.Series(1.0, index=daily.index)
    num = lambda col, default: pd.to_numeric(daily[col], errors="coerce").astype(float) if col in daily else default
    coverage = num("coverage", ones)
    production = daily["production_day"].astype(bool) if "production_day" in daily else pd.Series(False, index=daily.index)
    liquid = num("liquid_t", ones * 0)
    reasons = pd.Series([None] * len(daily), index=daily.index, dtype=object)
    low = ~(coverage >= min_coverage)
    reasons[low] = [f"meter coverage {float(c):.1%} < {min_coverage:.0%}" for c in coverage[low]]
    no_tonnes = production & ~np.isfinite(liquid) & reasons.isna()
    reasons[no_tonnes] = "production day without matched tonnage"
    if "heat_kwh" in daily and "kwh_furnace" in daily:
        furnace = num("kwh_furnace", ones)
        share = num("heat_kwh", ones) / furnace.where(furnace > 0)
        gap = production & (share < HEAT_ENERGY_MIN) & reasons.isna()
        reasons[gap] = [f"detected heats explain {float(v):.1%} of furnace kWh (meter gap inside a heat)" for v in share[gap]]
    if "heats_matched" in daily and "heats" in daily:
        heats = num("heats", ones)
        logged = num("heats_matched", ones) / heats.where(heats > 0)
        unlogged = production & (logged < HEAT_LOG_MIN) & reasons.isna()
        reasons[unlogged] = [f"heat log covers {float(v):.0%} of heats" for v in logged[unlogged]]
    excluded = [{"date": str(daily.at[i, "date"]) if "date" in daily else str(i), "reason": reasons[i]}
                for i in daily.index[reasons.notna()]]
    return reasons.isna(), excluded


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
    Lag-1 residual Pearson correlation assumes observations are equally spaced
    and chronological; dates, when present, are sorted before estimating it.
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
    # Exact fits have roundoff residuals, not identifiable serial correlation.
    if rmse < np.finfo(float).eps ** 0.5 * float(y.mean()) or n < 3:
        rho = 0.0
    elif np.std(residual[:-1]) == 0 or np.std(residual[1:]) == 0:
        rho = 0.0
    else:
        rho = float(np.clip(np.corrcoef(residual[:-1], residual[1:])[0, 1], -1 + 1e-9, 1 - 1e-9))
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
                         ashrae, resolution)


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
            "series": series, "model": asdict(model), "provenance": provenance}
