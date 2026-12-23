"""Compressed-air leak detector using clip-on motor current or power alone.

Mirrors UrjaLens's compressor physics (loaded duty, cycle length, off-time,
and starts per hour) without needing pressure transducers or PLC valve tags.
A pressure-augmented explainable scorer and a pure-numpy Isolation Forest are
included strictly for apples-to-apples comparison on labelled datasets.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Iterable, Sequence

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig

EULER_GAMMA = 0.5772156649015329
MAD_NORMAL_SCALE = 1.4826
IQR_NORMAL_SCALE = 1.3489795
DEFAULT_MAX_GAP_S = 60.0
DEFAULT_MIN_OBS_S = 1800.0
DEFAULT_NOMINAL_STEP_S = 10.0
DEFAULT_PERSISTENCE_HOURS = 2
DEFAULT_CUT_IN_BAR = 8.2
CLIP_Z = 10.0
SATURATION_DUTY = 0.98


@dataclass(frozen=True)
class RollingDutyRule:
    """Locked simple power-only leak rule (one sentence, no saturating averaging).

    Alert when loaded duty exceeds its trailing ``window_days`` median by more
    than ``delta_pp`` percentage points for ``persistence_hours`` consecutive
    valid calendar hours.
    """

    window_days: int = 28
    min_valid_hours: int = 168
    delta_pp: float = 20.0
    persistence_hours: int = 3
    max_gap_s: float = DEFAULT_MAX_GAP_S
    min_obs_s: float = DEFAULT_MIN_OBS_S
    nominal_step_s: float | None = None


DEFAULT_ROLLING_RULE = RollingDutyRule()

POWER_FEATURE_SPECS: tuple[tuple[str, float, float, float], ...] = (
    # (column, direction (+1 higher = leak), relative_floor, absolute_floor)
    ("duty", 1.0, 0.10, 0.01),
    ("starts_per_h", 1.0, 0.10, 0.20),
    ("mean_load_cycle_s", 1.0, 0.10, 10.0),
    ("mean_off_s", -1.0, 0.10, 60.0),
)

PRESSURE_EXTRA_SPECS: tuple[tuple[str, float, float, float], ...] = (
    ("tp3_med", -1.0, 0.0, 0.10),
    ("tp3_low_frac", 1.0, 0.0, 0.05),
)

IF_FEATURES: tuple[str, ...] = (
    "duty",
    "powered_duty",
    "starts_per_h",
    "mean_load_cycle_s",
    "mean_off_s",
)

HOURLY_COLUMNS: tuple[str, ...] = (
    "obs_s",
    "load_s",
    "pow_s",
    "starts",
    "duty",
    "powered_duty",
    "starts_per_h",
    "mean_load_cycle_s",
    "mean_off_s",
    "n_complete_cycles",
    "n_complete_off",
    "valid",
    "tp3_med",
    "tp3_low_frac",
)


@dataclass(frozen=True)
class StateThresholds:
    """Three-mode motor current/power thresholds (OFF, UNLOADED, LOADED)."""

    off_threshold: float
    load_threshold: float
    centroids: tuple[float, float, float]
    degenerate: bool = False


@dataclass(frozen=True)
class FailureWindow:
    """Published fault window used for evaluation."""

    id: str
    start: pd.Timestamp
    end: pd.Timestamp
    label: str = "Air leak"
    source_nr: str = ""
    report_note: str = ""


def fit_state_thresholds(
    signal: Sequence[float] | np.ndarray | pd.Series,
    *,
    max_iter: int = 30,
) -> StateThresholds:
    """Fit unsupervised 1D 3-means thresholds for OFF / UNLOADED / LOADED modes.

    Deterministic initialization at quantiles [0.10, 0.75, 0.99] so it runs
    identically across machines without random seeds or valve labels.
    """
    arr = np.asarray(signal, dtype=float)
    arr = arr[np.isfinite(arr)]
    if arr.size < 3:
        med = float(arr[0]) if arr.size else 0.0
        return StateThresholds(
            off_threshold=med + 1.0,
            load_threshold=med + 2.0,
            centroids=(med, med, med),
            degenerate=True,
        )
    lo, hi = float(arr.min()), float(arr.max())
    if hi - lo < 1e-6:
        return StateThresholds(
            off_threshold=lo + 0.5,
            load_threshold=lo + 1.0,
            centroids=(lo, lo, lo),
            degenerate=True,
        )

    # Cap memory/runtime on multi-million-row training sets deterministically.
    if arr.size > 250_000:
        idx = np.linspace(0, arr.size - 1, 250_000, dtype=int)
        sample = np.sort(arr)[idx]
    else:
        sample = arr

    centers = np.quantile(sample, [0.10, 0.75, 0.99]).astype(float)
    if np.unique(np.round(centers, 6)).size < 3:
        centers = np.array([lo, 0.5 * (lo + hi), hi], dtype=float)

    for _ in range(max_iter):
        dists = np.abs(sample[:, None] - centers[None, :])
        labels = np.argmin(dists, axis=1)
        new_centers = centers.copy()
        for k in range(3):
            mask = labels == k
            if np.any(mask):
                new_centers[k] = float(np.mean(sample[mask]))
        new_centers.sort()
        if np.max(np.abs(new_centers - centers)) < 1e-6:
            centers = new_centers
            break
        centers = new_centers

    c0, c1, c2 = (float(centers[0]), float(centers[1]), float(centers[2]))
    # If the two upper modes collapsed (e.g., on/off compressor without unload),
    # fall back to a two-mode split between low and high.
    if c2 - c1 < 0.1 * (c2 - c0):
        mid = 0.5 * (c0 + c2)
        return StateThresholds(
            off_threshold=mid,
            load_threshold=mid,
            centroids=(c0, c1, c2),
            degenerate=True,
        )
    return StateThresholds(
        off_threshold=0.5 * (c0 + c1),
        load_threshold=0.5 * (c1 + c2),
        centroids=(c0, c1, c2),
        degenerate=False,
    )


def _clean_inputs(
    timestamps: Sequence | pd.DatetimeIndex | pd.Series,
    signal: Sequence[float] | np.ndarray | pd.Series,
    pressure: Sequence[float] | np.ndarray | pd.Series | None = None,
) -> tuple[pd.DatetimeIndex, np.ndarray, np.ndarray | None, np.ndarray]:
    ts = pd.DatetimeIndex(pd.to_datetime(timestamps))
    sig = np.asarray(signal, dtype=float)
    if len(ts) != len(sig):
        raise ValueError("timestamps and signal must have equal length")
    pres = None if pressure is None else np.asarray(pressure, dtype=float)
    if pres is not None and len(pres) != len(ts):
        raise ValueError("pressure must have the same length as timestamps")
    if len(ts) == 0:
        return ts, sig, pres, np.zeros(0, dtype=bool)
    if ts.isna().any():
        raise ValueError("timestamps cannot contain NaT")
    if ts.duplicated().any():
        raise ValueError("timestamps contain duplicates")
    if not ts.is_monotonic_increasing:
        order = np.argsort(ts.asi8, kind="mergesort")
        ts = ts[order]
        sig = sig[order]
        if pres is not None:
            pres = pres[order]
    ok = np.isfinite(sig)
    # Mark every valid sample immediately preceded by one or more non-finite
    # samples so a NaN always breaks the contiguous segment, even when the
    # surrounding timestamps are closer than max_gap_s.
    prev_ok = np.r_[False, ok[:-1]]
    broken_before = ok & (~prev_ok)
    ts = ts[ok]
    sig = sig[ok]
    if pres is not None:
        pres = pres[ok]
    return ts, sig, pres, broken_before[ok]


def _complete_run_durations(mask: np.ndarray, dur_s: np.ndarray) -> np.ndarray:
    """Durations of complete interior True runs inside one contiguous segment."""
    if mask.size < 3:
        return np.empty(0, dtype=float)
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    out = []
    for a, b in zip(edges[::2], edges[1::2]):
        if a > 0 and b < mask.size:
            out.append(float(dur_s[a:b].sum()))
    return np.asarray(out, dtype=float)


def extract_hourly_features(
    timestamps: Sequence | pd.DatetimeIndex | pd.Series,
    signal: Sequence[float] | np.ndarray | pd.Series,
    thresholds: StateThresholds,
    *,
    pressure: Sequence[float] | np.ndarray | pd.Series | None = None,
    cut_in_bar: float = DEFAULT_CUT_IN_BAR,
    max_gap_s: float = DEFAULT_MAX_GAP_S,
    nominal_step_s: float | None = None,
    min_obs_s: float = DEFAULT_MIN_OBS_S,
) -> pd.DataFrame:
    """Aggregate raw motor current/power readings into gap-aware hourly features.

    Segments break whenever ``dt > max_gap_s`` or a sample is non-finite. No gap
    is filled or interpolated. Load-start counts and complete cycle/off durations
    are measured strictly within a single contiguous segment.
    """
    ts, sig, pres, broken_before = _clean_inputs(timestamps, signal, pressure)
    if len(ts) == 0:
        return pd.DataFrame(columns=HOURLY_COLUMNS, index=pd.DatetimeIndex([], name="hour"))

    if len(ts) >= 2:
        raw_dt = np.diff(ts.as_unit("ns").asi8) / 1e9
        dt_ok = (raw_dt > 0) & (raw_dt <= max_gap_s)
        in_gap_ok = dt_ok & (~broken_before[1:])
        if nominal_step_s is None:
            nominal_step_s = float(np.median(raw_dt[in_gap_ok])) if np.any(in_gap_ok) else DEFAULT_NOMINAL_STEP_S
        prev_dt = np.r_[np.inf, raw_dt]
        seg_break = (prev_dt > max_gap_s) | broken_before
        seg = np.cumsum(seg_break) - 1
        next_same_seg = np.r_[seg[:-1] == seg[1:], False]
        next_dt = np.r_[raw_dt, np.nan]
        dur_s = np.where(next_same_seg & (next_dt > 0) & (next_dt <= max_gap_s), next_dt, nominal_step_s)
    else:
        if nominal_step_s is None:
            nominal_step_s = DEFAULT_NOMINAL_STEP_S
        seg = np.zeros(1, dtype=int)
        dur_s = np.array([float(nominal_step_s)], dtype=float)

    loaded = sig >= thresholds.load_threshold
    powered = sig >= thresholds.off_threshold

    # A load start only counts when the immediately preceding sample is in the
    # same contiguous segment and was not loaded.
    prev_loaded = np.r_[True, loaded[:-1]]
    prev_same_seg = np.r_[False, seg[:-1] == seg[1:]]
    load_start = loaded & (~prev_loaded) & prev_same_seg

    hours = ts.floor("h")
    # Complete interior loaded and non-loaded cycles, assigned to the hour
    # where the cycle ends so causality is preserved.
    load_cycle_rows: list[tuple[pd.Timestamp, float]] = []
    off_cycle_rows: list[tuple[pd.Timestamp, float]] = []
    seg_edges = np.flatnonzero(np.diff(np.r_[-1, seg, -2]))
    for sa, sb in zip(seg_edges[:-1], seg_edges[1:]):
        m_load = loaded[sa:sb]
        d_seg = dur_s[sa:sb]
        ts_seg = hours[sa:sb]
        edges = np.flatnonzero(np.diff(np.r_[False, m_load, False]))
        for a, b in zip(edges[::2], edges[1::2]):
            if a > 0 and b < m_load.size:
                load_cycle_rows.append((ts_seg[b - 1], float(d_seg[a:b].sum())))
        m_off = ~m_load
        o_edges = np.flatnonzero(np.diff(np.r_[False, m_off, False]))
        for a, b in zip(o_edges[::2], o_edges[1::2]):
            if a > 0 and b < m_off.size:
                off_cycle_rows.append((ts_seg[b - 1], float(d_seg[a:b].sum())))

    work = pd.DataFrame(
        {
            "hour": hours,
            "obs_s": dur_s,
            "load_s": np.where(loaded, dur_s, 0.0),
            "pow_s": np.where(powered, dur_s, 0.0),
            "starts": load_start.astype(float),
        }
    )
    if pres is not None:
        work["tp3"] = pres
        work["tp3_low"] = np.where(np.isfinite(pres), (pres < cut_in_bar).astype(float), np.nan)

    grouped = work.groupby("hour", sort=True)
    out = grouped[["obs_s", "load_s", "pow_s", "starts"]].sum()
    out["duty"] = np.where(out["obs_s"] > 0, out["load_s"] / out["obs_s"], np.nan)
    out["powered_duty"] = np.where(out["pow_s"] > 0, out["load_s"] / out["pow_s"], np.nan)
    out["starts_per_h"] = np.where(out["obs_s"] > 0, out["starts"] / (out["obs_s"] / 3600.0), np.nan)

    if load_cycle_rows:
        lc = pd.DataFrame(load_cycle_rows, columns=["hour", "dur"]).groupby("hour")["dur"]
        out["mean_load_cycle_s"] = lc.mean().reindex(out.index)
        out["n_complete_cycles"] = lc.count().reindex(out.index).fillna(0).astype(int)
    else:
        out["mean_load_cycle_s"] = np.nan
        out["n_complete_cycles"] = 0

    if off_cycle_rows:
        oc = pd.DataFrame(off_cycle_rows, columns=["hour", "dur"]).groupby("hour")["dur"]
        out["mean_off_s"] = oc.mean().reindex(out.index)
        out["n_complete_off"] = oc.count().reindex(out.index).fillna(0).astype(int)
    else:
        out["mean_off_s"] = np.nan
        out["n_complete_off"] = 0

    out["valid"] = out["obs_s"] >= min_obs_s
    if pres is not None:
        out["tp3_med"] = grouped["tp3"].median()
        out["tp3_low_frac"] = grouped["tp3_low"].mean()
    else:
        out["tp3_med"] = np.nan
        out["tp3_low_frac"] = np.nan

    out.index.name = "hour"
    return out.loc[:, list(HOURLY_COLUMNS)]


def reindex_hourly(features: pd.DataFrame, start: pd.Timestamp | None = None, end: pd.Timestamp | None = None) -> pd.DataFrame:
    """Reindex onto a complete hourly grid without filling gaps (missing -> valid=False)."""
    if features.empty and (start is None or end is None):
        return features
    lo = features.index.min() if start is None else pd.Timestamp(start).floor("h")
    hi = features.index.max() if end is None else pd.Timestamp(end).floor("h")
    full = pd.date_range(lo, hi, freq="h", name="hour")
    out = features.reindex(full)
    out["valid"] = out["valid"].fillna(False).astype(bool)
    for col in ("n_complete_cycles", "n_complete_off"):
        out[col] = out[col].fillna(0).astype(int)
    return out


class RobustFeatureScorer:
    """Explainable one-sided robust z-score composite trained on healthy hours."""

    def __init__(self, specs: Sequence[tuple[str, float, float, float]] = POWER_FEATURE_SPECS):
        self.specs = tuple(specs)
        self.medians: dict[str, float] = {}
        self.scales: dict[str, float] = {}
        self.threshold: float = math.inf

    def fit(self, train_df: pd.DataFrame, *, quantile: float = 0.99) -> "RobustFeatureScorer":
        valid = train_df[train_df["valid"].astype(bool)]
        self.medians = {}
        self.scales = {}
        for col, _, rel_floor, abs_floor in self.specs:
            vals = valid[col].to_numpy(dtype=float)
            vals = vals[np.isfinite(vals)]
            if vals.size == 0:
                self.medians[col] = float("nan")
                self.scales[col] = float("nan")
                continue
            med = float(np.median(vals))
            mad = float(np.median(np.abs(vals - med)))
            iqr = float(np.quantile(vals, 0.75) - np.quantile(vals, 0.25))
            scale = max(MAD_NORMAL_SCALE * mad, iqr / IQR_NORMAL_SCALE, rel_floor * abs(med), abs_floor)
            self.medians[col] = med
            self.scales[col] = scale
        scores = self.score(train_df)
        train_scores = scores[train_df["valid"].to_numpy(dtype=bool)]
        train_scores = train_scores[np.isfinite(train_scores)]
        self.threshold = float(np.quantile(train_scores, quantile)) if train_scores.size else math.inf
        return self

    def components(self, df: pd.DataFrame) -> pd.DataFrame:
        data: dict[str, np.ndarray] = {}
        valid_mask = df["valid"].to_numpy(dtype=bool)
        for col, direction, _, _ in self.specs:
            med = self.medians.get(col, float("nan"))
            scale = self.scales.get(col, float("nan"))
            vals = df[col].to_numpy(dtype=float)
            if not np.isfinite(med) or not np.isfinite(scale) or scale <= 0:
                data[col] = np.full(len(df), np.nan)
                continue
            z = direction * (vals - med) / scale
            comp = np.clip(z, 0.0, CLIP_Z)
            comp = np.where(valid_mask & np.isfinite(vals), comp, np.nan)
            data[col] = comp
        return pd.DataFrame(data, index=df.index)

    def score(self, df: pd.DataFrame) -> np.ndarray:
        if df.empty:
            return np.empty(0, dtype=float)
        comp = self.components(df).to_numpy(dtype=float)
        count = np.sum(np.isfinite(comp), axis=1)
        total = np.nansum(comp, axis=1)
        out = np.divide(total, count, out=np.full(len(df), np.nan), where=count > 0)
        return np.where(df["valid"].to_numpy(dtype=bool), out, np.nan)

    def explain_row(self, row: pd.Series) -> dict[str, float]:
        out: dict[str, float] = {}
        if not bool(row.get("valid", False)):
            return out
        for col, direction, _, _ in self.specs:
            med = self.medians.get(col, float("nan"))
            scale = self.scales.get(col, float("nan"))
            val = float(row.get(col, float("nan")))
            if np.isfinite(val) and np.isfinite(med) and np.isfinite(scale) and scale > 0:
                out[col] = round(float(np.clip(direction * (val - med) / scale, 0.0, CLIP_Z)), 3)
        return out


def _avg_path_length(n: float) -> float:
    if n <= 1:
        return 0.0
    if n == 2:
        return 1.0
    return float(2.0 * (math.log(n - 1.0) + EULER_GAMMA) - 2.0 * (n - 1.0) / n)


class _IsoNode:
    __slots__ = ("feat", "split", "left", "right", "size")

    def __init__(self, size: int, feat: int = -1, split: float = 0.0, left=None, right=None):
        self.size = size
        self.feat = feat
        self.split = split
        self.left = left
        self.right = right


class NumpyIsolationForest:
    """Pure-numpy Isolation Forest (Liu, Ting & Zhou 2008). Zero extra deps."""

    def __init__(
        self,
        features: Sequence[str] = IF_FEATURES,
        *,
        n_trees: int = 100,
        max_samples: int = 256,
        seed: int = 42,
    ):
        self.features = tuple(features)
        self.n_trees = n_trees
        self.max_samples = max_samples
        self.seed = seed
        self.medians: np.ndarray = np.empty(0, dtype=float)
        self.stds: np.ndarray = np.empty(0, dtype=float)
        self.trees: list[_IsoNode] = []
        self.sample_size: int = 0
        self.c_n: float = 1.0
        self.threshold: float = math.inf

    def _prepare(self, df: pd.DataFrame, fit_stats: bool = False) -> np.ndarray:
        raw = df.loc[:, list(self.features)].to_numpy(dtype=float)
        if fit_stats:
            medians = np.zeros(raw.shape[1], dtype=float)
            stds = np.ones(raw.shape[1], dtype=float)
            for j in range(raw.shape[1]):
                col = raw[:, j]
                ok = np.isfinite(col)
                if np.any(ok):
                    medians[j] = float(np.median(col[ok]))
                    s = float(np.std(col[ok]))
                    stds[j] = s if s > 1e-9 else 1.0
            self.medians = medians
            self.stds = stds
        filled = np.where(np.isfinite(raw), raw, self.medians[None, :])
        return (filled - self.medians[None, :]) / self.stds[None, :]

    def _build_tree(self, x: np.ndarray, depth: int, max_depth: int, rng: np.random.Generator) -> _IsoNode:
        n, p = x.shape
        if depth >= max_depth or n <= 1:
            return _IsoNode(size=n)
        # Try random features until one has a non-degenerate range.
        order = rng.permutation(p)
        for feat in order:
            col = x[:, feat]
            lo, hi = float(col.min()), float(col.max())
            if hi - lo > 1e-12:
                split = float(rng.uniform(lo, hi))
                left_mask = col < split
                if np.any(left_mask) and np.any(~left_mask):
                    return _IsoNode(
                        size=n,
                        feat=int(feat),
                        split=split,
                        left=self._build_tree(x[left_mask], depth + 1, max_depth, rng),
                        right=self._build_tree(x[~left_mask], depth + 1, max_depth, rng),
                    )
        return _IsoNode(size=n)

    def _path_lengths(self, node: _IsoNode, x: np.ndarray, out: np.ndarray, idx: np.ndarray, depth: int) -> None:
        if idx.size == 0:
            return
        if node.feat < 0 or node.left is None or node.right is None:
            out[idx] = depth + _avg_path_length(float(node.size))
            return
        go_left = x[idx, node.feat] < node.split
        if np.any(go_left):
            self._path_lengths(node.left, x, out, idx[go_left], depth + 1)
        if np.any(~go_left):
            self._path_lengths(node.right, x, out, idx[~go_left], depth + 1)

    def fit(self, train_df: pd.DataFrame, *, quantile: float = 0.99) -> "NumpyIsolationForest":
        valid = train_df[train_df["valid"].astype(bool)]
        if valid.empty:
            self.trees = []
            self.threshold = math.inf
            return self
        x = self._prepare(valid, fit_stats=True)
        n = x.shape[0]
        self.sample_size = min(self.max_samples, n)
        self.c_n = _avg_path_length(float(self.sample_size))
        max_depth = max(1, int(math.ceil(math.log2(max(2, self.sample_size)))))
        rng = np.random.default_rng(self.seed)
        self.trees = []
        for _ in range(self.n_trees):
            sub = rng.choice(n, size=self.sample_size, replace=False) if n > self.sample_size else np.arange(n)
            self.trees.append(self._build_tree(x[sub], 0, max_depth, rng))
        train_scores = self.score(valid)
        train_scores = train_scores[np.isfinite(train_scores)]
        self.threshold = float(np.quantile(train_scores, quantile)) if train_scores.size else math.inf
        return self

    def score(self, df: pd.DataFrame) -> np.ndarray:
        if df.empty or not self.trees or self.c_n <= 0:
            return np.full(len(df), np.nan)
        x = self._prepare(df, fit_stats=False)
        n = x.shape[0]
        total = np.zeros(n, dtype=float)
        idx = np.arange(n)
        for tree in self.trees:
            lengths = np.zeros(n, dtype=float)
            self._path_lengths(tree, x, lengths, idx, 0)
            total += lengths
        mean_depth = total / len(self.trees)
        scores = np.power(2.0, -mean_depth / self.c_n)
        return np.where(df["valid"].to_numpy(dtype=bool), scores, np.nan)


def apply_persistence(
    hours: pd.DatetimeIndex,
    valid: np.ndarray,
    scores: np.ndarray,
    threshold: float,
    *,
    persistence: int = DEFAULT_PERSISTENCE_HOURS,
) -> np.ndarray:
    """Trigger True iff this hour and the prior ``persistence-1`` calendar hours
    are all valid and strictly exceed ``threshold``."""
    n = len(hours)
    if n == 0 or not math.isfinite(threshold):
        return np.zeros(n, dtype=bool)
    above = np.asarray(valid, dtype=bool) & np.isfinite(scores) & (np.asarray(scores, dtype=float) > threshold)
    if persistence <= 1:
        return above
    alarms = np.zeros(n, dtype=bool)
    ns = hours.as_unit("ns").asi8
    hour_ns = 3_600_000_000_000
    run = 0
    for i in range(n):
        if i > 0 and ns[i] - ns[i - 1] != hour_ns:
            run = 0
        if above[i]:
            run += 1
            if run >= persistence:
                alarms[i] = True
        else:
            run = 0
    return alarms


def rolling_duty_delta_score(
    hours: pd.DatetimeIndex,
    valid: np.ndarray,
    duty: np.ndarray,
    *,
    window_days: int = 28,
    min_valid_hours: int = 168,
) -> np.ndarray:
    """Hourly duty minus the strictly trailing 28-day median valid duty (in pp).

    Analogue of ``detectives.machine_health``'s 10 pp duty-delta warning rule,
    computed strictly causally from prior valid hours only.
    """
    s = pd.Series(np.where(valid, duty, np.nan), index=hours)
    # Shift by 1 hour so the reference excludes the current hour.
    ref_med = s.shift(1).rolling(f"{window_days}D", min_periods=min_valid_hours).median()
    delta_pp = (s - ref_med) * 100.0
    return np.where(valid & np.isfinite(delta_pp.to_numpy(dtype=float)), delta_pp.to_numpy(dtype=float), np.nan)


def translate_leak_to_foundry(
    excess_duty_fraction: float,
    cfg: PlantConfig = DEFAULT,
) -> dict:
    """Illustrative cost of the same duty increase on the configured foundry compressor.

    Always labelled as an illustrative translation for Sri Murugan Castings
    (1.5 t foundry, Tamil Nadu), never as Porto train savings.
    """
    d = max(0.0, float(excess_duty_fraction))
    shift_h = float(cfg.plant.shift_end_hour - cfg.plant.shift_start_hour)
    extra_h_day = d * shift_h
    loaded_kw = float(cfg.loads.compressor_prod_air_kw)
    incremental_kw = max(0.0, loaded_kw - float(cfg.loads.compressor_unload_kw))
    rate = float(cfg.tariff.energy_rs_per_unit)
    days = int(cfg.plant.production_days_per_year)
    kwh_day = extra_h_day * loaded_kw
    kwh_day_net_unload = extra_h_day * incremental_kw
    return {
        "label": "Illustrative foundry translation (not Porto train savings)",
        "excess_duty_pp": round(d * 100.0, 2),
        "shift_hours_per_day": shift_h,
        "extra_duty_hours_per_day": round(extra_h_day, 3),
        "compressor_loaded_kw": loaded_kw,
        "compressor_incremental_kw_vs_unload": incremental_kw,
        "tariff_rs_per_kwh": rate,
        "production_days_per_year": days,
        "extra_kwh_per_day_loaded": round(kwh_day, 2),
        "extra_rs_per_day_loaded": round(kwh_day * rate, 2),
        "extra_rs_per_year_loaded": round(kwh_day * rate * days, 0),
        "extra_rs_per_year_vs_unload": round(kwh_day_net_unload * rate * days, 0),
    }


def _count_episodes(
    hours: pd.DatetimeIndex,
    alarm: np.ndarray,
    valid: np.ndarray,
    *,
    episode_gap_h: float = 6.0,
    clear_valid_hours: int = 2,
) -> list[dict]:
    """Merge consecutive alarm hours into distinct episodes."""
    episodes: list[dict] = []
    active = False
    ep_start: pd.Timestamp | None = None
    ep_last: pd.Timestamp | None = None
    ep_hours = 0
    quiet_valid = 0
    for ts, is_alarm, is_valid in zip(hours, alarm, valid):
        if active and ep_last is not None and (ts - ep_last).total_seconds() > episode_gap_h * 3600.0:
            episodes.append({"start": ep_start.isoformat(), "end": ep_last.isoformat(), "hours": ep_hours})
            active = False
            quiet_valid = 0
        if is_alarm:
            if not active:
                active = True
                ep_start = ts
                ep_hours = 0
            ep_last = ts
            ep_hours += 1
            quiet_valid = 0
        elif active and is_valid:
            quiet_valid += 1
            if quiet_valid >= clear_valid_hours:
                episodes.append({"start": ep_start.isoformat(), "end": ep_last.isoformat(), "hours": ep_hours})
                active = False
                quiet_valid = 0
    if active and ep_start is not None and ep_last is not None:
        episodes.append({"start": ep_start.isoformat(), "end": ep_last.isoformat(), "hours": ep_hours})
    return episodes


def evaluate_detector(
    hours: pd.DatetimeIndex,
    valid: np.ndarray,
    duty: np.ndarray,
    scores: np.ndarray,
    threshold: float,
    failures: Iterable[FailureWindow],
    baseline_median_duty: float,
    *,
    pre_h: float = 48.0,
    post_h: float = 24.0,
    persistence: int = DEFAULT_PERSISTENCE_HOURS,
    episode_gap_h: float = 6.0,
    clear_valid_hours: int = 2,
    cfg: PlantConfig = DEFAULT,
) -> dict:
    """Score one detector under the locked pre-registered window protocol.

    Never computes overall accuracy, because sparse failures hide false-negative
    and false-alarm rates behind class imbalance.
    """
    valid = np.asarray(valid, dtype=bool)
    duty = np.asarray(duty, dtype=float)
    scores = np.asarray(scores, dtype=float)
    alarm = apply_persistence(hours, valid, scores, threshold, persistence=persistence)
    failure_list = list(failures)

    # Mark exclusion buffers [start - pre_h, end + post_h] for healthy counting.
    in_any_buffer = np.zeros(len(hours), dtype=bool)
    per_failure: list[dict] = []
    for f in failure_list:
        pre_start = f.start - pd.Timedelta(hours=pre_h)
        post_end = f.end + pd.Timedelta(hours=post_h)
        in_buffer = (hours >= pre_start) & (hours <= post_end)
        in_any_buffer |= in_buffer

        warn_mask = (hours >= pre_start) & (hours <= f.end)
        during_mask = (hours >= f.start) & (hours <= f.end)
        early_mask = (hours >= pre_start) & (hours < f.start)

        warn_alarms = hours[warn_mask & alarm]
        during_alarms = hours[during_mask & alarm]
        early_alarms = hours[early_mask & alarm]
        detected = len(warn_alarms) > 0
        first_alarm = warn_alarms[0] if detected else None
        # Positive lead_hours = detected BEFORE reported start; negative = AFTER.
        lead_hours = round((f.start - first_alarm).total_seconds() / 3600.0, 2) if first_alarm is not None else None

        warn_scores = scores[warn_mask & valid]
        warn_scores = warn_scores[np.isfinite(warn_scores)]
        peak_score = round(float(warn_scores.max()), 3) if warn_scores.size else None

        during_duty = duty[during_mask & valid]
        during_duty = during_duty[np.isfinite(during_duty)]
        mean_duty = float(during_duty.mean()) if during_duty.size else None
        excess = max(0.0, mean_duty - baseline_median_duty) if mean_duty is not None else None

        per_failure.append(
            {
                "id": f.id,
                "source_nr": f.source_nr,
                "start": f.start.isoformat(),
                "end": f.end.isoformat(),
                "duration_h": round((f.end - f.start).total_seconds() / 3600.0, 2),
                "report_note": f.report_note,
                "detected": detected,
                "detected_early": len(early_alarms) > 0,
                "detected_during": len(during_alarms) > 0,
                "first_alarm": first_alarm.isoformat() if first_alarm is not None else None,
                "lead_hours": lead_hours,
                "alarm_hours_in_warning_zone": int((warn_mask & alarm).sum()),
                "alarm_hours_during": int((during_mask & alarm).sum()),
                "valid_hours_in_warning_zone": int((warn_mask & valid).sum()),
                "valid_hours_during": int((during_mask & valid).sum()),
                "peak_score_in_warning_zone": peak_score,
                "mean_duty_during_pct": round(mean_duty * 100.0, 2) if mean_duty is not None else None,
                "foundry_translation": translate_leak_to_foundry(excess, cfg) if excess is not None else None,
            }
        )

    healthy_grid = ~in_any_buffer
    healthy_valid = healthy_grid & valid
    healthy_alarm = healthy_valid & alarm
    healthy_valid_h = int(healthy_valid.sum())
    healthy_calendar_h = int(healthy_grid.sum())
    healthy_obs_weeks = healthy_valid_h / 168.0
    healthy_cal_weeks = healthy_calendar_h / 168.0

    # Extract healthy episodes without merging across excluded failure buffers.
    ep_hours = hours[healthy_grid]
    ep_alarm = alarm[healthy_grid]
    ep_valid = valid[healthy_grid]
    episodes = _count_episodes(
        ep_hours,
        ep_alarm,
        ep_valid,
        episode_gap_h=episode_gap_h,
        clear_valid_hours=clear_valid_hours,
    )
    fa_hours = int(healthy_alarm.sum())
    detected_count = sum(1 for r in per_failure if r["detected"])
    during_count = sum(1 for r in per_failure if r["detected_during"])

    return {
        "threshold": round(float(threshold), 4) if math.isfinite(threshold) else None,
        "persistence_hours": persistence,
        "detected_count": detected_count,
        "detected_during_count": during_count,
        "failure_count": len(failure_list),
        "failures": per_failure,
        "healthy_valid_hours": healthy_valid_h,
        "healthy_calendar_hours": healthy_calendar_h,
        "healthy_observed_weeks": round(healthy_obs_weeks, 2),
        "healthy_calendar_weeks": round(healthy_cal_weeks, 2),
        "false_alarm_episodes": len(episodes),
        "false_alarm_hours": fa_hours,
        "fa_episodes_per_obs_week": round(len(episodes) / healthy_obs_weeks, 3) if healthy_obs_weeks > 0 else 0.0,
        "fa_episodes_per_cal_week": round(len(episodes) / healthy_cal_weeks, 3) if healthy_cal_weeks > 0 else 0.0,
        "fa_hours_per_obs_week": round(fa_hours / healthy_obs_weeks, 3) if healthy_obs_weeks > 0 else 0.0,
        "healthy_alarm_share": round(fa_hours / healthy_valid_h, 4) if healthy_valid_h > 0 else 0.0,
        "alarm_hours_total": int(alarm.sum()),
        "episodes_sample": episodes[:20],
    }


def detect_rolling_duty_leaks(
    timestamps: Sequence | pd.DatetimeIndex | pd.Series,
    signal: Sequence[float] | np.ndarray | pd.Series,
    *,
    rule: RollingDutyRule = DEFAULT_ROLLING_RULE,
    thresholds: StateThresholds | None = None,
    calibration_end: pd.Timestamp | None = None,
    episode_gap_h: float = 6.0,
    clear_valid_hours: int = 2,
) -> dict:
    """Run the locked simple power-only air-leak rule on a single current/power stream.

    Designed for direct integration by ``urjalens.detectives``: uses only a
    clip-on motor current or power series, never interpolates gaps, never
    averages ``starts_per_h`` into duty (preventing continuous-load saturation),
    and returns plain-English alarm episodes.
    """
    ts_arr = pd.DatetimeIndex(pd.to_datetime(timestamps))
    sig_arr = np.asarray(signal, dtype=float)
    if thresholds is None:
        if calibration_end is not None and len(ts_arr):
            cal_mask = ts_arr < pd.Timestamp(calibration_end)
            fit_sig = sig_arr[cal_mask] if np.any(cal_mask) else sig_arr
        else:
            fit_sig = sig_arr
        thresholds = fit_state_thresholds(fit_sig)

    hourly = reindex_hourly(
        extract_hourly_features(
            ts_arr,
            sig_arr,
            thresholds,
            max_gap_s=rule.max_gap_s,
            nominal_step_s=rule.nominal_step_s,
            min_obs_s=rule.min_obs_s,
        )
    )
    if hourly.empty:
        return {
            "rule": rule,
            "thresholds": thresholds,
            "hourly": hourly,
            "episodes": [],
        }

    valid = hourly["valid"].to_numpy(dtype=bool)
    duty = hourly["duty"].to_numpy(dtype=float)
    s_duty = pd.Series(np.where(valid, duty, np.nan), index=hourly.index)
    ref_med = s_duty.shift(1).rolling(f"{rule.window_days}D", min_periods=rule.min_valid_hours).median()
    ref_arr = ref_med.to_numpy(dtype=float)
    delta_pp = np.where(valid & np.isfinite(ref_arr), (duty - ref_arr) * 100.0, np.nan)
    alarm = apply_persistence(
        hourly.index,
        valid,
        delta_pp,
        rule.delta_pp,
        persistence=rule.persistence_hours,
    )

    hourly = hourly.copy()
    hourly["ref_median_duty"] = ref_arr
    hourly["delta_pp"] = delta_pp
    hourly["alarm"] = alarm
    hourly["saturated_98"] = valid & np.isfinite(duty) & (duty >= SATURATION_DUTY)

    raw_eps = _count_episodes(
        hourly.index,
        alarm,
        valid,
        episode_gap_h=episode_gap_h,
        clear_valid_hours=clear_valid_hours,
    )
    episodes = []
    for ep in raw_eps:
        a, b = pd.Timestamp(ep["start"]), pd.Timestamp(ep["end"])
        sub = hourly.loc[(hourly.index >= a) & (hourly.index <= b) & hourly["valid"]]
        peak_duty = float(sub["duty"].max() * 100.0) if len(sub) else 0.0
        max_delta = float(np.nanmax(sub["delta_pp"].to_numpy(dtype=float))) if len(sub) else 0.0
        ref_pct = float(np.nanmedian(sub["ref_median_duty"].to_numpy(dtype=float)) * 100.0) if len(sub) else 0.0
        has_98 = bool((sub["duty"] >= SATURATION_DUTY).any()) if len(sub) else False
        has_95 = bool((sub["duty"] >= 0.95).any()) if len(sub) else False
        hours_98 = int((sub["duty"] >= SATURATION_DUTY).sum()) if len(sub) else 0
        episodes.append(
            {
                **ep,
                "peak_duty_pct": round(peak_duty, 1),
                "ref_duty_pct": round(ref_pct, 1),
                "max_delta_pp": round(max_delta, 1),
                "has_98pct_hour": has_98,
                "has_95pct_hour": has_95,
                "hours_98pct": hours_98,
                "reason": (
                    f"Loaded duty hit {peak_duty:.0f}% vs {ref_pct:.0f}% usual "
                    f"({rule.window_days}-day median, +{max_delta:.0f} pp) for {ep['hours']} h"
                ),
            }
        )

    return {
        "rule": rule,
        "thresholds": thresholds,
        "hourly": hourly,
        "episodes": episodes,
    }


def summarize_supervisor_alarms(
    hours: pd.DatetimeIndex,
    valid: np.ndarray,
    duty: np.ndarray,
    alarm: np.ndarray,
    in_buffer: np.ndarray,
    *,
    episode_gap_h: float = 6.0,
    clear_valid_hours: int = 2,
) -> dict:
    """Summarize unexplained alarms the way a plant supervisor receives them."""
    valid = np.asarray(valid, dtype=bool)
    duty = np.asarray(duty, dtype=float)
    alarm = np.asarray(alarm, dtype=bool)
    healthy_grid = ~np.asarray(in_buffer, dtype=bool)
    healthy_valid = healthy_grid & valid

    eps = _count_episodes(
        hours[healthy_grid],
        alarm[healthy_grid],
        valid[healthy_grid],
        episode_gap_h=episode_gap_h,
        clear_valid_hours=clear_valid_hours,
    )
    ep_98 = 0
    ep_95 = 0
    hrs_98 = 0
    hrs_tot = 0
    by_month: dict[str, int] = {}
    for ep in eps:
        a, b = pd.Timestamp(ep["start"]), pd.Timestamp(ep["end"])
        mo = a.strftime("%Y-%m")
        by_month[mo] = by_month.get(mo, 0) + 1
        m = (hours >= a) & (hours <= b) & healthy_valid
        d_ep = duty[m]
        d_ep = d_ep[np.isfinite(d_ep)]
        if d_ep.size == 0:
            continue
        hrs_tot += int(d_ep.size)
        hrs_98 += int((d_ep >= SATURATION_DUTY).sum())
        if float(d_ep.max()) >= SATURATION_DUTY:
            ep_98 += 1
        if float(d_ep.max()) >= 0.95:
            ep_95 += 1

    cal_months = max(1e-9, float(healthy_grid.sum()) / (30.4375 * 24.0))
    obs_months = max(1e-9, float(healthy_valid.sum()) / (30.4375 * 24.0))
    n_eps = len(eps)
    return {
        "episodes": n_eps,
        "episodes_per_cal_month": round(n_eps / cal_months, 2),
        "episodes_per_obs_month": round(n_eps / obs_months, 2),
        "episodes_with_98pct_hour": ep_98,
        "share_episodes_with_98pct_hour": round(ep_98 / n_eps, 4) if n_eps else 0.0,
        "episodes_with_95pct_hour": ep_95,
        "share_episodes_with_95pct_hour": round(ep_95 / n_eps, 4) if n_eps else 0.0,
        "alarm_hours_98pct": hrs_98,
        "alarm_hours_in_episodes": hrs_tot,
        "share_hours_98pct": round(hrs_98 / hrs_tot, 4) if hrs_tot else 0.0,
        "episodes_by_month": dict(sorted(by_month.items())),
    }
