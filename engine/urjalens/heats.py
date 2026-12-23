"""Hysteresis heat segmentation and time-ordered operator-log reconciliation."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .model import HEAT_COLUMNS
from .aggregate import interpolate_short_gaps
from .tariff import _step_hours

# Assumptions: noise rejection, OFF hysteresis and maximum brief power dropout.
OFF_KW = 40.0
MIN_HEAT_MIN = 3.0
MAX_DROPOUT_MIN = 8.0
MELT_ON_SHARE = 0.50
HOLD_CEILING_SHARE = 0.35
MATCH_TOLERANCE_MIN = 20.0
# Assumption: after a charging pause the power supply is back near full power
# within the first minute; a fresh heat's soft-start ramp is below this.
RESUME_ON_SHARE = 0.75


def detect_heats(furnace_kw: pd.Series, rated_kw: float) -> pd.DataFrame:
    """Segment noisy signatures with an 8-min context-dependent pause bridge.

    Before a terminal holding phase, OFF is charging; after HOLD an OFF followed
    by more HOLD is sampling. HOLD then OFF then a ramp is a new heat. Missing
    runs <=5 min are interpolated. Longer gaps are listed in attrs['data_gaps'];
    segments touching them are omitted rather than inventing heat energy.
    MAX_DROPOUT_MIN is the configurable merge-gap assumption in minutes.
    """
    if rated_kw <= 0:
        raise ValueError("rated_kw must be positive")
    if not isinstance(furnace_kw.index, pd.DatetimeIndex) or furnace_kw.index.tz is None:
        raise ValueError("furnace_kw needs a timezone-aware DatetimeIndex")
    if not furnace_kw.index.is_monotonic_increasing or not furnace_kw.index.is_unique:
        raise ValueError("furnace_kw index must be sorted and unique")
    if furnace_kw.empty:
        return pd.DataFrame(columns=HEAT_COLUMNS)
    furnace_kw = interpolate_short_gaps(furnace_kw)
    step = _step_hours(furnace_kw.index)
    step_min = step * 60
    values = furnace_kw.to_numpy(dtype=float)
    gaps = np.flatnonzero(np.diff(np.r_[False, np.isnan(values), False]))
    gap_spans = list(zip(gaps[::2], gaps[1::2]))
    on = values >= OFF_KW
    boundaries = np.flatnonzero(np.diff(np.r_[False, on, False]))
    spans = list(zip(boundaries[::2], boundaries[1::2]))
    merged = []
    for a, b in spans:
        merge = False
        if merged and (a - merged[-1][1]) * step_min <= MAX_DROPOUT_MIN:
            prev_a, prev_b = merged[-1]
            tail = values[prev_a:prev_b]
            high = np.flatnonzero(tail > rated_kw * MELT_ON_SHARE)
            terminal_hold = len(tail) - high[-1] - 1 if len(high) else len(tail)
            next_high = values[a:min(b, a + 3)].max() > rated_kw * MELT_ON_SHARE
            # A charging pause on a hot bath resumes at full power at once; a new
            # heat on a cold charge ramps up. Without this, a heat with almost no
            # hold followed by a quick tap read as a pause and two heats merged.
            resumes_hot = values[a] >= rated_kw * RESUME_ON_SHARE
            merge = len(high) * step_min >= MIN_HEAT_MIN and np.isfinite(values[prev_b:a]).all() and ((terminal_hold < 3 and resumes_hot) or not next_high)
        if merge:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    rows, counts = [], {}
    index = furnace_kw.index
    for a, b in merged:
        if any(abs(a - gb) <= MAX_DROPOUT_MIN or abs(b - ga) <= MAX_DROPOUT_MIN for ga, gb in gap_spans):
            continue
        v = values[a:b]
        melt = np.flatnonzero(v > rated_kw * MELT_ON_SHARE)
        if len(melt) * step_min < MIN_HEAT_MIN:
            continue
        # A low-power ramp belongs to melting; HOLD begins only after first MELT.
        holding = np.zeros(len(v), dtype=bool)
        last_melt = int(np.flatnonzero(v > rated_kw * MELT_ON_SHARE)[-1]) + 1
        holding[last_melt:] = True
        start = index[a]
        end = index[b] if b < len(index) else index[-1] + pd.Timedelta(hours=step)
        melt_end = index[a] + pd.Timedelta(hours=last_melt * step)
        key = start.strftime("%Y%m%d")
        counts[key] = counts.get(key, 0) + 1
        hold_kwh = float(v[holding].sum() * step)
        kwh = float(v.sum() * step)
        rows.append((f"{key}-{counts[key]:02d}", start, melt_end, end, kwh, kwh - hold_kwh,
                     hold_kwh, float(holding.sum() * step_min), float(v.max()), np.nan, np.nan, np.nan, np.nan))
    result = pd.DataFrame(rows, columns=HEAT_COLUMNS)
    result.attrs["data_gaps"] = [(index[a].isoformat(), (index[b] if b < len(index) else index[-1] + pd.Timedelta(minutes=1)).isoformat()) for a, b in gap_spans]
    return result


def match_heat_log(detected: pd.DataFrame, heat_log: pd.DataFrame) -> pd.DataFrame:
    """Match nearest tap timestamps within 20 min, once each and without crossing."""
    result = detected.copy()
    for col in ("heat_no", "grade"):
        result[col] = pd.Series([None] * len(result), index=result.index, dtype=object)
    result["tonnes"] = np.nan
    result["sec_kwh_per_t"] = np.nan
    result["log_flag"] = pd.Series("missing_log", index=result.index, dtype=object)
    order = result.sort_values("end").index.tolist()
    cursor = 0
    for log in heat_log.sort_values("logged_at").itertuples(index=False):
        candidates = []
        for pos in range(cursor, len(order)):
            delta = (result.at[order[pos], "end"] - log.logged_at).total_seconds() / 60
            if delta > MATCH_TOLERANCE_MIN:
                break
            if abs(delta) <= MATCH_TOLERANCE_MIN:
                candidates.append((abs(delta), pos))
        if not candidates:
            continue
        _, pos = min(candidates)
        ix = order[pos]
        result.at[ix, "heat_no"] = log.heat_no
        result.at[ix, "grade"] = log.grade
        plausible = pd.notna(log.tonnes_tapped) and .5 <= log.tonnes_tapped <= 3.0
        result.at[ix, "log_flag"] = "ok" if plausible else "implausible_tonnage"
        # An implausible entry (e.g. 14.5 t typed for 1.45 t) must not reach any
        # per-tonne figure: daily SEC, carbon allocation or the passport.
        if plausible:
            result.at[ix, "tonnes"] = log.tonnes_tapped
            result.at[ix, "sec_kwh_per_t"] = result.at[ix, "kwh"] / log.tonnes_tapped
        cursor = pos + 1
    return result.loc[:, HEAT_COLUMNS + ("log_flag",)]


FLAG_ORDER = ("possible_merged", "possible_split", "implausible_tonnage", "missing_log", "long_hold", "high_sec")
# Assumption: a matched heat below this share of the grade melt benchmark is
# likely a split fragment receiving another cycle's full tapped weight.
SPLIT_SEC_RATIO = 0.70


def heat_flags(heat, cfg) -> list[str]:
    """Quality and practice flags for one matched heat, most important first.

    ``possible_merged``: SEC above ``merged_sec_ratio`` x the grade melt benchmark
    (two furnace cycles detected as one). ``possible_split``: SEC below
    ``SPLIT_SEC_RATIO`` x the grade melt benchmark (a split fragment carrying a
    full heat's weight). ``long_hold``: holding above ``long_hold_min``.
    ``high_sec``: SEC above ``high_sec_ratio`` x the grade practice target. Log
    problems come from ``match_heat_log``.
    """
    get = heat.get if hasattr(heat, "get") else lambda k, d=None: getattr(heat, k, d)
    targets = cfg.heat_targets
    flags = set()
    grade = get("grade")
    sec = get("sec_kwh_per_t")
    sec = float(sec) if sec is not None and pd.notna(sec) else None
    melt = cfg.twin.melt_kwh_per_t.get(grade) if isinstance(grade, str) else None
    target = targets.practice_sec_kwh_per_t.get(grade) if isinstance(grade, str) else None
    log_flag = get("log_flag")
    if isinstance(log_flag, str) and log_flag in ("missing_log", "implausible_tonnage"):
        flags.add(log_flag)
    merged = bool(melt and sec is not None and sec > targets.merged_sec_ratio * melt)
    if merged:
        flags.add("possible_merged")
    split = bool(melt and sec is not None and sec < SPLIT_SEC_RATIO * melt)
    if split:
        flags.add("possible_split")
    hold = get("hold_min")
    if hold is not None and pd.notna(hold) and float(hold) > targets.long_hold_min:
        flags.add("long_hold")
    if not merged and not split and target and sec is not None and sec > targets.high_sec_ratio * target:
        flags.add("high_sec")
    return [f for f in FLAG_ORDER if f in flags]


def score_detection(detected: pd.DataFrame, truth_heats: pd.DataFrame) -> dict:
    """Score one-to-one temporal overlaps; errors use matched truth only."""
    truth = list(truth_heats.sort_values("start").itertuples(index=False))
    det = list(detected.sort_values("start").itertuples(index=False))
    i = j = 0
    errors, starts, holds = [], [], []
    while i < len(truth) and j < len(det):
        a, b = truth[i], det[j]
        if b.end <= a.start:
            j += 1
        elif a.end <= b.start:
            i += 1
        else:
            errors.append(abs(b.kwh - a.kwh) / a.kwh * 100)
            starts.append(abs((b.start - a.start).total_seconds()) / 60)
            holds.append(abs(b.hold_min - a.hold_min))
            i += 1
            j += 1
    matched = len(errors)
    precision = matched / len(det) if det else float(not truth)
    recall = matched / len(truth) if truth else float(not det)
    return {"precision": precision, "recall": recall, "f1": 2 * precision * recall / (precision + recall) if precision + recall else 0.0,
            "n_true": len(truth), "n_detected": len(det),
            "median_abs_kwh_err_pct": float(np.median(errors)) if errors else np.nan,
            "p95_abs_kwh_err_pct": float(np.percentile(errors, 95)) if errors else np.nan,
            "median_abs_start_err_min": float(np.median(starts)) if starts else np.nan,
            "median_abs_hold_err_min": float(np.median(holds)) if holds else np.nan,
            "p95_abs_start_err_min": float(np.percentile(starts, 95)) if starts else np.nan,
            "p95_abs_hold_err_min": float(np.percentile(holds, 95)) if holds else np.nan}
