"""Independent stress validation (v2) of UrjaLens heat detection, log matching and waste detectives.

What this measures
------------------
The real engine functions, called unchanged:

* ``urjalens.heats.detect_heats``    furnace-signature heat segmentation
* ``urjalens.heats.match_heat_log``  operator-log reconciliation
* ``urjalens.detectives.run_detectives``  the eight waste rules, for one local day

Independence
------------
Signals come from a generator written here. It does not import ``urjalens.twin`` or
``urjalens.cycle`` and never passes ground truth to the engine. The only shared
inputs are plant facts from ``urjalens.config.DEFAULT`` (rating, shift hours, fixed
loads, tariff bands, contract demand), which a real plant would also supply.
Scoring is also written here: heats are matched one-to-one by maximum time overlap
(Hungarian assignment), not with the engine's ``score_detection``. The engine's
score is reported next to ours as a cross-check only.

Truth classes for detective faults
----------------------------------
Each injected fault is labelled ``positive`` (clearly above the rule threshold the
engine documents), ``borderline`` (near it) or ``sub_threshold`` (below it).
Positive-class recall asks whether the implementation meets its own stated rule
under stress. The other classes give the sensitivity curve, and a sub-threshold
miss does not count as a failure. The label boundaries are the ``LABEL_*``
constants below. The report records the engine constants they assume and flags
any drift.

Usage (Linux, repo root)
------------------------
    python3 scripts/stress_v2.py --scale full --workers 4
    python3 scripts/stress_v2.py --scale quick            # about a quarter of the runs
    python3 scripts/stress_v2.py --scale smoke --no-md    # seconds; harness check only

Writes ``docs/stress_v2.json``. In ``docs/STRESS_V2.md`` it rewrites only the
text between the RESULTS markers.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import subprocess
import sys
import time
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, replace
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import linear_sum_assignment

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "engine"
if str(ENGINE) not in sys.path:
    sys.path.insert(0, str(ENGINE))

from urjalens import detectives as _det_mod  # noqa: E402
from urjalens import heats as _heat_mod  # noqa: E402
from urjalens.config import ALL_COLUMNS, CHANNELS, DEFAULT  # noqa: E402
from urjalens.detectives import run_detectives  # noqa: E402
from urjalens.heats import detect_heats, match_heat_log, score_detection  # noqa: E402
from urjalens.model import HEAT_LOG_COLUMNS  # noqa: E402

DEFAULT_SEED = 20261219
DEFAULT_JSON = ROOT / "docs" / "stress_v2.json"
DEFAULT_MD = ROOT / "docs" / "STRESS_V2.md"
MD_BEGIN = "<!-- STRESS_V2_RESULTS:BEGIN -->"
MD_END = "<!-- STRESS_V2_RESULTS:END -->"

CFG = DEFAULT
TZ = CFG.plant.timezone
RATED = float(CFG.plant.furnace_power_kw)
MIN_PER_DAY = 1440
REF = pd.Timestamp("2026-01-01", tz=TZ)

# Plant facts (from config) used by the generator.
SHIFT = (CFG.plant.shift_start_hour * 60, CFG.plant.shift_end_hour * 60)
LUNCH = tuple(int(s.split(":")[0]) * 60 + int(s.split(":")[1]) for s in CFG.twin.lunch_break)
CD = float(CFG.plant.contract_demand_kva)
UNMETERED = float(CFG.plant.unmetered_share)
PROD_AIR = float(CFG.loads.compressor_prod_air_kw)
UNLOAD = float(CFG.loads.compressor_unload_kw)
CLEAN_PF = float(CFG.urjalens.power_factor)
CLEAN_LEAK = float(CFG.urjalens.compressor_leak_share)
NIGHT_LIGHT = float(CFG.urjalens.night_lighting_kw)
COOL_KW = float(CFG.urjalens.cooling_kw)
AFTER_RUN = int(round(CFG.urjalens.cooling_after_run_h * 60))
PRACTICE_HOLD = int(round(CFG.twin.hold_median_min_after))
FLOOR_KVA = float(CFG.tariff.floor_kva(CD))
FIXED_CHANNEL = {"sand_plant_moulding": "sand_plant", "fettling_shot_blast": "fettling",
                 "dust_collector": "dust_collector", "lighting_fans_day": "lighting", "office_misc": "office"}

# Generator assumptions (ours, not engine constants).
LUNCH_STANDBY = 0.20          # sand plant / fettling share during lunch
COMP_CYCLE = 20               # compressor load/unload cycle, minutes
COMP_SHIFT_DUTY = 0.96        # loaded share while air is in demand
COOL_MARGIN = 10              # clean cooling stops this many minutes before the allowed after-run ends
PF_NOISE = 0.0008
EVENING_PEAK = 18 * 60 + 5    # moved heats start here in the peak-melting fault
WEEKDAY = pd.Timestamp("2026-11-18", tz=TZ)   # Wednesday, day 18 of the billing month
SUNDAY = pd.Timestamp("2026-11-22", tz=TZ)
HISTORY_DAYS = 34
N_BASES = 3
HEAT_START = pd.Timestamp("2026-03-02", tz=TZ)

# Truth-label boundaries for detective faults (see module docstring).
LABEL_OFFSHIFT_POS_MIN, LABEL_OFFSHIFT_SUB_MIN = 45, 20
LABEL_LIGHT_POS_KW, LABEL_LIGHT_SUB_KW = 4.0, 1.5
LABEL_COOL_POS_MIN, LABEL_COOL_SUB_MIN = 45, 20
LABEL_HOLD_POS_MIN, LABEL_HOLD_SUB_MIN = 22, 14
LABEL_PF_POS, LABEL_PF_SUB, LABEL_PF_POS_MIN, LABEL_PF_SUB_MIN = 0.95, 0.965, 25, 10
LABEL_MD_POS_MARGIN_KVA, LABEL_MD_SUB_MARGIN_KVA = 40.0, 10.0
LABEL_LEAK_POS, LABEL_LEAK_SUB = 0.25, 0.12
LABEL_ANOM_NIGHT_POS_KW, LABEL_ANOM_NIGHT_SUB_KW = 8.0, 4.0
LABEL_ANOM_SHIFT_POS_KW, LABEL_ANOM_SHIFT_SUB_KW = 35.0, 10.0
LABEL_ANOM_POS_MIN, LABEL_ANOM_SUB_MIN = 45, 20

# Engine constants the labels assume; the report flags drift.
ASSUMED_ENGINE = {
    "heats.OFF_KW": 40.0, "heats.MIN_HEAT_MIN": 3.0, "heats.MAX_DROPOUT_MIN": 8.0,
    "heats.MELT_ON_SHARE": 0.50, "heats.HOLD_CEILING_SHARE": 0.35, "heats.MATCH_TOLERANCE_MIN": 20.0,
    "heats.RESUME_ON_SHARE": 0.75, "detectives.IDLE_MARGIN_KW": 2.0, "detectives.MIN_IDLE_MIN": 30,
    "detectives.LEAK_SHARE_ALERT": 0.18, "detectives.PF_ALERT": 0.96, "detectives.PF_MIN_MIN": 15,
    "detectives.DEMAND_ALERT_SHARE": 0.90, "detectives.ANOMALY_Z": 4.0, "detectives.ANOMALY_MIN_MIN": 30,
    "detectives.ANOMALY_MIN_KW": 5.0, "detectives.HOLD_ALERT_MULTIPLE": 2.5,
}

DETECTIVES = ("off_shift_idle", "compressor_leak", "cooling_after_run", "furnace_holding",
              "peak_melting", "power_factor", "max_demand", "anomaly")
CLASSES = ("positive", "borderline", "sub_threshold")
ENERGY_DETECTIVES = ("off_shift_idle", "cooling_after_run", "furnace_holding", "anomaly")

SCALES = {
    "smoke": {"heat_days": 2, "log_days": 2, "det_reps": 1, "clean_reps": 1, "det_limit": 1},
    "quick": {"heat_days": 10, "log_days": 10, "det_reps": 1, "clean_reps": 1, "det_limit": None},
    "full": {"heat_days": 40, "log_days": 40, "det_reps": 3, "clean_reps": 4, "det_limit": None},
}


# --------------------------------------------------------------------------- utilities

def rng_for(*parts) -> np.random.Generator:
    """A generator seeded from a stable hash of the parts (independent of run order)."""
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).digest()
    return np.random.default_rng(int.from_bytes(digest[:8], "little"))


def _int(rng, lo_hi) -> int:
    return int(rng.integers(int(lo_hi[0]), int(lo_hi[1]) + 1))


def to_min(values) -> np.ndarray:
    values = list(values)
    if not values:
        return np.zeros(0, dtype=np.int64)
    idx = pd.DatetimeIndex(values).tz_convert(TZ)
    return np.asarray((idx - REF) // pd.Timedelta(minutes=1), dtype=np.int64)


def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    edges = np.flatnonzero(np.diff(np.r_[False, np.asarray(mask, bool), False].astype(np.int8)))
    return [(int(a), int(b)) for a, b in zip(edges[::2], edges[1::2])]


def ratio(k, n):
    return float(k) / n if n else None


def wilson(k, n, z=1.959964):
    """95% Wilson score interval for k successes in n trials (None when n = 0)."""
    if not n:
        return None
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return [max(0.0, centre - half), min(1.0, centre + half)]


def dist(values) -> dict:
    a = np.asarray([float(v) for v in values if v is not None and np.isfinite(v)], dtype=float)
    if not len(a):
        return {"n": 0, "median": None, "p95": None, "max": None, "mean": None}
    return {"n": int(len(a)), "median": float(np.median(a)), "p95": float(np.percentile(a, 95)),
            "max": float(a.max()), "mean": float(a.mean())}


def clean_json(obj):
    if isinstance(obj, dict):
        return {str(k): clean_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [clean_json(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        return float(obj) if np.isfinite(obj) else None
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    if isinstance(obj, (pd.Timestamp,)):
        return obj.isoformat()
    return obj


def tariff_rate(index: pd.DatetimeIndex, pf=None) -> np.ndarray:
    """Rs per kWh at each minute, computed here from the configured bands."""
    t = CFG.tariff
    local = index.tz_convert(TZ)
    hours = np.asarray(local.hour + local.minute / 60, dtype=float)
    rate = np.full(len(index), np.nan)
    for _, a, b, mult in t.bands:
        rate[(hours >= a) & (hours < b)] = t.energy_rs_per_unit * mult
    if t.billing_unit == "kVAh" and pf is not None:
        rate = rate / np.asarray(pf, dtype=float)
    return rate


def band_minutes(name: str) -> np.ndarray:
    hours = np.arange(MIN_PER_DAY) / 60
    mask = np.zeros(MIN_PER_DAY, dtype=bool)
    for band, a, b, _ in CFG.tariff.bands:
        if band == name:
            mask |= (hours >= a) & (hours < b)
    return mask


def engine_constants() -> dict:
    values = {}
    for key in ASSUMED_ENGINE:
        module, name = key.split(".")
        values[key] = getattr(_heat_mod if module == "heats" else _det_mod, name, None)
    drift = {k: {"assumed": ASSUMED_ENGINE[k], "engine": v} for k, v in values.items()
             if v is None or not np.isclose(float(v), float(ASSUMED_ENGINE[k]))}
    return {"values": values, "drift": drift}


# --------------------------------------------------------------------------- furnace signatures

@dataclass(frozen=True)
class HeatShape:
    melt_share: tuple = (0.875, 1.0)        # melt kW as a share of the rating
    tonnes: tuple = (1.30, 1.60)
    melt_kwh_per_t: tuple = (560.0, 640.0)
    ramp_min: tuple = (2, 6)                # soft-start ramp, 0.15 -> 0.70 x melt kW
    pauses: tuple = (0, 2)                  # charging pauses (0 kW) inside melting
    pause_min: tuple = (2, 7)
    hold_kw: tuple = (120.0, 220.0)
    hold_min: tuple | None = None           # None: lognormal, median 7 min, clipped 1-14
    sample_dip_p: float = 0.3               # 1-3 min sampling dip inside holds >= 8 min
    gap_min: tuple = (10, 25)               # tap / turnaround between heats (furnace off)


@dataclass(frozen=True)
class Observation:
    noise: float = 0.02                     # multiplicative Gaussian sd on powered minutes
    idle_kw: tuple = (0.0, 8.0)             # reading while the furnace is off
    blips_per_day: int = 0                  # spurious full-power spikes while off
    blip_min: tuple = (1, 2)
    short_dropout_rate: float = 0.0         # per-minute start rate of 1-5 min missing runs
    long_gaps_per_day: int = 0
    long_gap_min: tuple = (10, 40)


def heat_signature(rng, shape: HeatShape, hold_override=None, allow_dip=True) -> dict:
    melt_kw = RATED * float(rng.uniform(*shape.melt_share))
    tonnes = float(rng.uniform(*shape.tonnes))
    energy = tonnes * float(rng.uniform(*shape.melt_kwh_per_t))
    grade = "FG260" if rng.random() < 0.6 else "SG500-7"
    ramp = melt_kw * np.linspace(0.15, 0.70, _int(rng, shape.ramp_min))
    melt_n = max(8, int(round((energy - ramp.sum() / 60) / melt_kw * 60)))
    melt = np.full(melt_n, melt_kw)
    n_pause = _int(rng, shape.pauses)
    cuts: list[int] = []
    if n_pause and melt_n > 12:
        for c in rng.permutation(np.arange(5, melt_n - 3)):
            if all(abs(int(c) - o) >= 6 for o in cuts):
                cuts.append(int(c))
            if len(cuts) == n_pause:
                break
    pieces, prev = [], 0
    for c in sorted(cuts):
        pieces += [melt[prev:c], np.zeros(_int(rng, shape.pause_min))]
        prev = c
    pieces.append(melt[prev:])
    melt_phase = np.concatenate(pieces)
    if hold_override is not None:
        hold_n = int(hold_override)
    elif shape.hold_min is None:
        hold_n = int(np.clip(round(rng.lognormal(np.log(7.0), 0.45)), 1, 14))
    else:
        hold_n = _int(rng, shape.hold_min)
    hold_kw = float(rng.uniform(*shape.hold_kw))
    hold = np.full(hold_n, hold_kw)
    dip = 0
    if allow_dip and hold_n >= 8 and rng.random() < shape.sample_dip_p:
        dip = int(rng.integers(1, 4))
        at = int(rng.integers(2, hold_n - dip - 1))
        hold[at:at + dip] = 0.0
    return {"values": np.concatenate([ramp, melt_phase, hold]), "melt_len": len(ramp) + len(melt_phase),
            "hold_min": hold_n, "hold_kw": hold_kw, "melt_kw": melt_kw, "tonnes": tonnes, "grade": grade,
            "pauses": len(cuts), "dip_min": dip}


def truth_row(day, i, t, sig) -> dict:
    n = len(sig["values"])
    return {"heat_no": f"{day:%Y%m%d}-T{i + 1:02d}", "grade": sig["grade"], "tonnes": sig["tonnes"],
            "start": day + pd.Timedelta(minutes=t), "melt_end": day + pd.Timedelta(minutes=t + sig["melt_len"]),
            "end": day + pd.Timedelta(minutes=t + n), "kwh": float(sig["values"].sum() / 60),
            "hold_min": float(sig["hold_min"]), "hold_kw": sig["hold_kw"], "melt_kw": sig["melt_kw"],
            "start_min": int(t), "melt_end_min": int(t + sig["melt_len"]), "end_min": int(t + n)}


TRUTH_COLUMNS = ("heat_no", "grade", "tonnes", "start", "melt_end", "end", "kwh", "hold_min", "hold_kw",
                 "melt_kw", "start_min", "melt_end_min", "end_min")


def truth_frame(rows) -> pd.DataFrame:
    return pd.DataFrame(list(rows), columns=list(TRUTH_COLUMNS))


def furnace_day(rng, day, n_heats, shape, first_start=(360, 420), last_end=1430):
    values = np.zeros(MIN_PER_DAY)
    heats = []
    t = _int(rng, first_start)
    for i in range(int(n_heats)):
        sig = heat_signature(rng, shape)
        n = len(sig["values"])
        if t + n > last_end:
            break
        values[t:t + n] = sig["values"]
        heats.append(truth_row(day, i, t, sig))
        t += n + _int(rng, shape.gap_min)
    return values, heats


def observe(rng, clean: np.ndarray, obs: Observation):
    n = len(clean)
    out = clean * (1 + rng.normal(0, obs.noise, n)) if obs.noise else clean.copy()
    off = clean <= 0
    lo, hi = obs.idle_kw
    out[off] = rng.uniform(lo, hi, int(off.sum())) if hi > lo else lo
    out = np.maximum(out, 0.0)
    free = off.copy()
    blips = []
    for _ in range(obs.blips_per_day):
        length = _int(rng, obs.blip_min)
        for _attempt in range(50):
            p = int(rng.integers(10, n - length - 10))
            if free[p - 10:p + length + 10].all():
                out[p:p + length] = RATED * rng.uniform(0.85, 1.0, length)
                free[p - 10:p + length + 10] = False
                blips.append((p, p + length))
                break
    nan = np.zeros(n, dtype=bool)
    if obs.short_dropout_rate:
        for s in np.flatnonzero(rng.random(n) < obs.short_dropout_rate):
            nan[s:s + _int(rng, (1, 5))] = True
    for _ in range(obs.long_gaps_per_day):
        length = _int(rng, obs.long_gap_min)
        s = int(rng.integers(0, n - length))
        nan[s:s + length] = True
    out[nan] = np.nan
    return out, nan, blips


# --------------------------------------------------------------------------- heat scoring

def match_intervals(ts, te, ds, de):
    """One-to-one assignment maximising overlap minutes; pairs need positive overlap."""
    ov = np.zeros((len(ts), len(ds)))
    if not len(ts) or not len(ds):
        return [], ov
    ov = np.clip(np.minimum(te[:, None], de[None, :]) - np.maximum(ts[:, None], ds[None, :]), 0, None).astype(float)
    r, c = linear_sum_assignment(-ov)
    return [(int(i), int(j)) for i, j in zip(r, c) if ov[i, j] > 0], ov


def score_heats(truth: pd.DataFrame, det: pd.DataFrame, observable=None):
    ts, te = to_min(truth.start), to_min(truth.end)
    ds, de = to_min(det.start), to_min(det.end)
    pairs, ov = match_intervals(ts, te, ds, de)
    n_t, n_d, tp = len(ts), len(ds), len(pairs)
    tk, dk = truth.kwh.to_numpy(float), det.kwh.to_numpy(float)
    th, dh = truth.hold_min.to_numpy(float), det.hold_min.to_numpy(float)
    kwh = [(dk[j] - tk[i]) / tk[i] * 100 for i, j in pairs]
    precision, recall = ratio(tp, n_d), ratio(tp, n_t)
    res = {"n_true": n_t, "n_detected": n_d, "tp": tp, "fp": n_d - tp, "fn": n_t - tp,
           "merges": int(((ov > 0).sum(axis=0) >= 2).sum()) if ov.size else 0,
           "splits": int(((ov > 0).sum(axis=1) >= 2).sum()) if ov.size else 0,
           "precision": precision, "precision_ci": wilson(tp, n_d),
           "recall": recall, "recall_ci": wilson(tp, n_t),
           "f1": (2 * precision * recall / (precision + recall)
                  if precision is not None and recall is not None and precision + recall else None),
           "abs_kwh_err_pct": dist([abs(v) for v in kwh]), "signed_kwh_err_pct": dist(kwh),
           "abs_start_err_min": dist([abs(ds[j] - ts[i]) for i, j in pairs]),
           "abs_end_err_min": dist([abs(de[j] - te[i]) for i, j in pairs]),
           "abs_hold_err_min": dist([abs(dh[j] - th[i]) for i, j in pairs])}
    if observable is not None:
        obs_idx = np.flatnonzero(observable)
        matched = {i for i, _ in pairs}
        k = sum(1 for i in obs_idx if i in matched)
        res.update(n_true_observable=int(len(obs_idx)), recall_observable=ratio(k, len(obs_idx)),
                   recall_observable_ci=wilson(k, len(obs_idx)))
    return res, pairs


def long_gap_mask(nan: np.ndarray, short_max=5) -> np.ndarray:
    mask = np.zeros(len(nan), dtype=bool)
    for a, b in runs(nan):
        if b - a > short_max:
            mask[a:b] = True
    return mask


def build_heat_series(seed, name, days, n_heats, shape, obs, purpose="heats"):
    values, truth, nan_all, blips = [], [], [], 0
    for d in range(days):
        day = HEAT_START + pd.Timedelta(days=d)
        rng = rng_for(seed, purpose, name, d)
        clean, heats = furnace_day(rng, day, int(rng.choice(np.asarray(n_heats))), shape)
        obs_v, nan, bl = observe(rng, clean, obs)
        values.append(obs_v)
        truth += heats
        nan_all.append(nan)
        blips += len(bl)
    idx = pd.date_range(HEAT_START, periods=days * MIN_PER_DAY, freq="min", name="ts")
    return pd.Series(np.concatenate(values), index=idx, name="furnace"), truth, np.concatenate(nan_all), blips


def run_heat_family(seed, name, scope, days, n_heats, shape=HeatShape(), obs=Observation()) -> dict:
    series, truth, nan, blips = build_heat_series(seed, name, days, n_heats, shape, obs)
    t0 = time.perf_counter()
    det = detect_heats(series, RATED)
    seconds = time.perf_counter() - t0
    tdf = truth_frame(truth)
    gap = long_gap_mask(nan)
    ts = to_min(tdf.start) - to_min([HEAT_START])[0]
    te = to_min(tdf.end) - to_min([HEAT_START])[0]
    observable = np.array([not gap[max(0, s - 8):min(len(gap), e + 8)].any() for s, e in zip(ts, te)], dtype=bool)
    score, _ = score_heats(tdf, det, observable)
    engine = score_detection(det, tdf.loc[:, ["start", "end", "kwh", "hold_min"]])
    score.update(name=name, scope=scope, days=days, false_heats_per_day=score["fp"] / days if days else None,
                 blips_injected=blips, missing_minutes=int(nan.sum()), long_gap_minutes=int(gap.sum()),
                 detect_seconds=seconds, engine_score_detection={k: engine[k] for k in
                                                                ("precision", "recall", "n_true", "n_detected",
                                                                 "median_abs_kwh_err_pct", "median_abs_start_err_min",
                                                                 "median_abs_hold_err_min")},
                 config={"n_heats": [int(v) for v in n_heats], "shape": asdict(shape), "observation": asdict(obs)})
    return score


def heat_families():
    fams = []

    def fam(name, scope, n_heats=tuple(range(4, 13)), shape=HeatShape(), obs=Observation()):
        fams.append((name, scope, n_heats, shape, obs))

    fam("baseline", "4-12 heats/day, 2% noise, 0-2 charging pauses of 2-7 min, sampling dips, 10-25 min tap gaps")
    for s in (0.0, 0.01, 0.03, 0.05, 0.10, 0.20):
        fam(f"noise_{s:g}", f"baseline with {s:.0%} multiplicative noise on powered minutes", obs=Observation(noise=s))
    fam("idle_0_35kw", "furnace-off readings 0-35 kW (below OFF_KW)", obs=Observation(idle_kw=(0.0, 35.0)))
    fam("idle_30_55kw", "furnace-off readings 30-55 kW (straddle OFF_KW = 40)", obs=Observation(idle_kw=(30.0, 55.0)))
    for lo, hi in ((1, 2), (3, 3), (5, 5)):
        fam(f"blips_{lo}_{hi}min", f"10 spurious full-power spikes/day of {lo}-{hi} min while off",
            obs=Observation(blips_per_day=10, blip_min=(lo, hi)))
    fam("short_dropouts_0.3pct", "missing 1-5 min runs starting at 0.3% of minutes",
        obs=Observation(short_dropout_rate=0.003))
    fam("short_dropouts_1pct", "missing 1-5 min runs starting at 1% of minutes", obs=Observation(short_dropout_rate=0.01))
    fam("long_gaps_2_per_day", "two 10-40 min outages per day; recall_observable excludes heats within 8 min of one",
        obs=Observation(long_gaps_per_day=2))
    for lo, hi in ((3, 5), (5, 8), (9, 12), (12, 30)):
        fam(f"tap_gap_{lo}_{hi}min", f"furnace-off gap between heats {lo}-{hi} min",
            shape=replace(HeatShape(), gap_min=(lo, hi)))
    for lo, hi in ((2, 7), (8, 8), (9, 12), (13, 20)):
        fam(f"charge_pause_{lo}_{hi}min", f"1-2 charging pauses of {lo}-{hi} min per heat (engine bridges <= 8 min)",
            shape=replace(HeatShape(), pauses=(1, 2), pause_min=(lo, hi)))
    for lo, hi in ((120, 220), (60, 100), (41, 50), (25, 38)):
        fam(f"hold_kw_{lo}_{hi}", f"holding power {lo}-{hi} kW (OFF_KW = 40)",
            shape=replace(HeatShape(), hold_kw=(float(lo), float(hi))))
    for lo, hi in ((1, 1), (2, 3), (5, 8), (15, 25), (40, 60), (80, 100)):
        fam(f"hold_min_{lo}_{hi}", f"holding time {lo}-{hi} min", shape=replace(HeatShape(), hold_min=(lo, hi)))
    for share in (0.95, 0.75, 0.62, 0.52, 0.45):
        fam(f"melt_share_{share:g}", f"melt power {share - 0.02:.2f}-{share + 0.02:.2f} x rating (MELT_ON_SHARE 0.50, RESUME 0.75)",
            shape=replace(HeatShape(), melt_share=(share - 0.02, share + 0.02)))
    for n in (1, 4, 8, 12, 14):
        fam(f"production_{n}", f"{n} heats planned per day (days truncate at 23:50)", n_heats=(n,))
    fam("clean_shift_no_heats", "no heats; idle 0-35 kW and 6 blips/day of 1-2 min: every detection is a false heat",
        n_heats=(0,), obs=Observation(blips_per_day=6, blip_min=(1, 2), idle_kw=(0.0, 35.0)))
    fam("combined_stress", "5% noise, idle 0-30 kW, 4 blips/day (1-2 min), 0.3% short dropouts, one 10-40 min outage/day",
        obs=Observation(noise=0.05, idle_kw=(0.0, 30.0), blips_per_day=4, short_dropout_rate=0.003, long_gaps_per_day=1))
    return fams


# --------------------------------------------------------------------------- operator-log matching

@dataclass(frozen=True)
class LogErrors:
    jitter_sd: float = 3.0       # minutes, clipped at +/- 3 sd around the bias
    bias_min: float = 0.0        # systematic clock offset
    missing: float = 0.0         # share of heats never logged
    typo: float = 0.0            # tonnes typed x10
    duplicate: float = 0.0       # second entry 1-4 min later under another heat number
    spurious: float = 0.0        # entries with no heat, per logged heat


def make_logs(rng, truth, err: LogErrors):
    rows, kinds, per_day = [], {}, Counter()
    for h in truth:
        if rng.random() < err.missing:
            kinds[h["heat_no"]] = "missing"
            continue
        sd = err.jitter_sd
        off = float(np.clip(rng.normal(err.bias_min, sd), err.bias_min - 3 * sd, err.bias_min + 3 * sd)) if sd > 0 else err.bias_min
        at = (h["end"] + pd.Timedelta(minutes=off)).round("s")
        typo = rng.random() < err.typo
        rows.append((h["heat_no"], h["start"].date(), h["grade"], h["tonnes"] * (10 if typo else 1), at))
        kinds[h["heat_no"]] = "typo" if typo else "real"
        if rng.random() < err.duplicate:
            rows.append((h["heat_no"] + "-DUP", h["start"].date(), h["grade"], h["tonnes"],
                         at + pd.Timedelta(minutes=float(rng.uniform(1, 4)))))
        per_day[h["start"].normalize()] += 1
    for day, count in sorted(per_day.items()):
        for k in range(int(rng.binomial(count, err.spurious)) if err.spurious else 0):
            rows.append((f"SPUR-{day:%Y%m%d}-{k}", day.date(), "FG260", 1.45,
                         day + pd.Timedelta(minutes=int(rng.integers(360, 1320)))))
    return pd.DataFrame(rows, columns=list(HEAT_LOG_COLUMNS)), kinds


def run_log_family(seed, name, scope, days, err: LogErrors) -> dict:
    series, truth, _, _ = build_heat_series(seed, name, days, tuple(range(8, 13)), HeatShape(),
                                            Observation(noise=0.01), purpose="logs")
    det = detect_heats(series, RATED)
    tdf = truth_frame(truth)
    _, pairs = score_heats(tdf, det)
    logs, kinds = make_logs(rng_for(seed, "logs-entries", name), truth, err)
    matched = match_heat_log(det, logs)
    truth_of = {j: i for i, j in pairs}
    c = Counter()
    sec_err = []
    for j in range(len(matched)):
        label = matched.heat_no.iloc[j]
        flag = matched.log_flag.iloc[j]
        sec = matched.sec_kwh_per_t.iloc[j]
        i = truth_of.get(j)
        if i is None:
            c["false_heat_labelled" if not pd.isna(label) else "false_heat_unlabelled"] += 1
            continue
        own = tdf.heat_no.iloc[i]
        kind = kinds.get(own, "missing")
        if pd.isna(label):
            c["unassigned_with_log" if kind != "missing" else "unassigned_no_log"] += 1
        elif label == own:
            c["correct"] += 1
            if kind == "typo":
                c["typo_correct"] += 1
                c["typo_flagged"] += int(flag == "implausible_tonnage")
                c["typo_sec_computed"] += int(not pd.isna(sec))
            elif not pd.isna(sec):
                truth_sec = tdf.kwh.iloc[i] / tdf.tonnes.iloc[i]
                sec_err.append(abs(sec - truth_sec) / truth_sec * 100)
        else:
            c["wrong"] += 1
            c["wrong_with_sec"] += int(not pd.isna(sec))
        if kind != "missing":
            c["matched_heats_with_log"] += 1
    labelled = c["correct"] + c["wrong"] + c["false_heat_labelled"]
    return {"name": name, "scope": scope, "days": days, "errors": asdict(err), "n_true": len(tdf),
            "n_detected": len(det), "n_log_rows": len(logs), "counts": dict(c),
            "label_accuracy": ratio(c["correct"], c["matched_heats_with_log"]),
            "label_accuracy_ci": wilson(c["correct"], c["matched_heats_with_log"]),
            "wrong_label_rate": ratio(c["wrong"] + c["false_heat_labelled"], labelled),
            "wrong_label_rate_ci": wilson(c["wrong"] + c["false_heat_labelled"], labelled),
            "typo_flag_rate": ratio(c["typo_flagged"], c["typo_correct"]),
            "abs_sec_err_pct_correct": dist(sec_err)}


def log_families():
    return [
        ("jitter_sd2", "log time = tap +/- N(0, 2 min); no other errors", LogErrors(jitter_sd=2)),
        ("jitter_sd5", "log time jitter sd 5 min", LogErrors(jitter_sd=5)),
        ("jitter_sd10", "log time jitter sd 10 min", LogErrors(jitter_sd=10)),
        ("jitter_sd15", "log time jitter sd 15 min (tolerance is 20 min)", LogErrors(jitter_sd=15)),
        ("late_bias_12", "logs 12 min late on average, sd 3", LogErrors(jitter_sd=3, bias_min=12)),
        ("late_bias_25", "logs 25 min late on average, sd 3 (beyond tolerance)", LogErrors(jitter_sd=3, bias_min=25)),
        ("messy", "sd 5; 5% missing, 5% x10 typos, 3% duplicates, 3% spurious",
         LogErrors(jitter_sd=5, missing=.05, typo=.05, duplicate=.03, spurious=.03)),
        ("very_messy", "sd 8; 15% missing, 10% typos, 10% duplicates, 10% spurious",
         LogErrors(jitter_sd=8, missing=.15, typo=.10, duplicate=.10, spurious=.10)),
    ]


# --------------------------------------------------------------------------- plant days for the detectives

DET_SHAPE = HeatShape(gap_min=(8, 20))
PRESETS = {"n0": {"n_heats": 0, "production": False}, "n3": {"n_heats": 3, "first_start": 600},
           "n4": {"n_heats": 4, "first_start": 600}, "n5": {"n_heats": 5, "first_start": 600},
           "n8": {"n_heats": 8, "first_start": 370}, "n10": {"n_heats": 10, "first_start": 370}}
LOG_PROFILES = {"normal": LogErrors(jitter_sd=3, missing=.05, typo=.03),
                "bad": LogErrors(jitter_sd=10, missing=.30, typo=.20, duplicate=.10, spurious=.10)}


def plant_day(rng, day, plan: dict) -> dict:
    """One clean local day of every channel, plus truth heats. Faults are added later."""
    production = bool(plan.get("production", True)) and day.day_of_week != 6
    n_heats = int(plan.get("n_heats", 0)) if production else 0
    m = np.arange(MIN_PER_DAY)
    shift = (m >= SHIFT[0]) & (m < SHIFT[1])
    lunch = (m >= LUNCH[0]) & (m < LUNCH[1])
    ch = {c: np.zeros(MIN_PER_DAY) for c in CHANNELS}
    if production:
        for name, (kw, a, b) in CFG.loads.fixed.items():
            c = FIXED_CHANNEL.get(name)
            if c is None:
                continue
            on = (m >= a * 60) & (m < b * 60)
            ch[c][on] = kw
            if c in ("sand_plant", "fettling"):
                ch[c][on & lunch] = kw * LUNCH_STANDBY
        ch["lighting"][~shift] = NIGHT_LIGHT
    else:
        ch["lighting"][:] = NIGHT_LIGHT
    hold_override = {int(k): v for k, v in plan.get("hold_override", {}).items()}
    move_k = int(plan.get("move_last_k", 0))
    heats = []
    t = int(plan.get("first_start", 600)) + int(rng.integers(0, 6))
    for i in range(n_heats):
        sig = heat_signature(rng, DET_SHAPE, hold_override=hold_override.get(i), allow_dip=i not in hold_override)
        n = len(sig["values"])
        if move_k and i == n_heats - move_k:
            t = max(t, EVENING_PEAK + int(rng.integers(0, 6)))
        if t < LUNCH[1] and t + n > LUNCH[0]:
            t = LUNCH[1] + int(rng.integers(0, 4))
        if t + n > SHIFT[1] - 5:
            break
        ch["furnace"][t:t + n] = sig["values"]
        heats.append(truth_row(day, i, t, sig))
        t += n + _int(rng, DET_SHAPE.gap_min)
    leak = float(plan.get("leak_share", CLEAN_LEAK))
    leak_kw = PROD_AIR * leak / (1 - leak)
    loaded = PROD_AIR + leak_kw
    duty = min(1.0, leak_kw / max(1.0, loaded - UNLOAD))
    pos = ((m + int(rng.integers(COMP_CYCLE))) % COMP_CYCLE + 0.5) / COMP_CYCLE
    idle_cycle = np.where(pos < duty, loaded, UNLOAD)
    if production:
        demand = shift & ~lunch
        ch["compressor"][demand] = np.where(pos < COMP_SHIFT_DUTY, loaded, UNLOAD)[demand]
        ch["compressor"][shift & lunch] = idle_cycle[shift & lunch]
    if heats:
        a = heats[0]["start_min"]
        b = min(MIN_PER_DAY, heats[-1]["end_min"] + AFTER_RUN - COOL_MARGIN)
        ch["cooling"][a:b] = COOL_KW
    pf = CLEAN_PF + rng.normal(0, PF_NOISE, MIN_PER_DAY)
    return {"day": day, "ch": ch, "pf": pf, "heats": heats, "idle_cycle": idle_cycle, "leak": leak,
            "leak_kw": leak_kw, "production": production, "planned_heats": n_heats}


def make_fault(dd, kind, detective, channel, a, b, cls, params, excess=None, truth_rs=None):
    day = dd["day"]
    truth_kwh = None
    if excess is not None:
        idx = pd.date_range(day, periods=MIN_PER_DAY, freq="min")
        truth_kwh = float(excess.sum() / 60)
        truth_rs = float((excess * tariff_rate(idx, dd["pf"])).sum() / 60)
    return {"kind": kind, "detective": detective, "channel": channel, "cls": cls, "params": params,
            "start": day + pd.Timedelta(minutes=int(a)), "end": day + pd.Timedelta(minutes=int(b)),
            "truth_kwh": truth_kwh, "truth_rs": truth_rs}


def klass(positive: bool, sub: bool) -> str:
    return "positive" if positive else ("sub_threshold" if sub else "borderline")


def _off_shift_window(dd, a, b):
    m = np.arange(MIN_PER_DAY)
    if dd["production"] and ((m[a:b] >= SHIFT[0]) & (m[a:b] < SHIFT[1])).any():
        raise ValueError("off-shift fault overlaps the production shift")


def inj_offshift_compressor(dd, rng, start, dur):
    a, b = int(start), min(MIN_PER_DAY, int(start) + int(dur))
    _off_shift_window(dd, a, b)
    dd["ch"]["compressor"][a:b] = dd["idle_cycle"][a:b]
    excess = np.zeros(MIN_PER_DAY)
    excess[a:b] = dd["idle_cycle"][a:b]
    d = b - a
    return make_fault(dd, "offshift_compressor", "off_shift_idle", "compressor", a, b,
                      klass(d >= LABEL_OFFSHIFT_POS_MIN, d <= LABEL_OFFSHIFT_SUB_MIN),
                      {"start_min": a, "dur_min": d}, excess)


def inj_night_lighting(dd, rng, start, dur, delta):
    a, b = int(start), min(MIN_PER_DAY, int(start) + int(dur))
    _off_shift_window(dd, a, b)
    dd["ch"]["lighting"][a:b] += delta
    excess = np.zeros(MIN_PER_DAY)
    excess[a:b] = delta
    d = b - a
    return make_fault(dd, "night_lighting", "off_shift_idle", "lighting", a, b,
                      klass(delta >= LABEL_LIGHT_POS_KW and d >= LABEL_OFFSHIFT_POS_MIN,
                            delta <= LABEL_LIGHT_SUB_KW or d <= LABEL_OFFSHIFT_SUB_MIN),
                      {"start_min": a, "dur_min": d, "delta_kw": delta}, excess)


def inj_cooling_overrun(dd, rng, extra):
    if not dd["heats"]:
        raise ValueError("cooling overrun needs a production day with heats")
    last = dd["heats"][-1]["end_min"]
    a, b = last + AFTER_RUN, min(MIN_PER_DAY, last + AFTER_RUN + int(extra))
    if b <= a:
        raise ValueError("no room for a cooling overrun before midnight")
    dd["ch"]["cooling"][last + AFTER_RUN - COOL_MARGIN:b] = COOL_KW
    excess = np.zeros(MIN_PER_DAY)
    excess[a:b] = COOL_KW
    d = b - a
    return make_fault(dd, "cooling_overrun", "cooling_after_run", "cooling", a, b,
                      klass(d >= LABEL_COOL_POS_MIN, d <= LABEL_COOL_SUB_MIN),
                      {"extra_min": d, "requested_extra_min": int(extra)}, excess)


def inj_cooling_idle_day(dd, rng, start, dur):
    if dd["heats"]:
        raise ValueError("idle-day cooling needs a day without heats")
    a, b = int(start), min(MIN_PER_DAY, int(start) + int(dur))
    dd["ch"]["cooling"][a:b] = COOL_KW
    excess = np.zeros(MIN_PER_DAY)
    excess[a:b] = COOL_KW
    d = b - a
    return make_fault(dd, "cooling_idle_day", "cooling_after_run", "cooling", a, b,
                      klass(d >= LABEL_COOL_POS_MIN, d <= LABEL_COOL_SUB_MIN), {"start_min": a, "dur_min": d}, excess)


def inj_low_pf(dd, rng, start, dur, value):
    a, b = int(start), min(MIN_PER_DAY, int(start) + int(dur))
    dd["pf"][a:b] = value + rng.normal(0, PF_NOISE, b - a)
    d = b - a
    return make_fault(dd, "low_pf", "power_factor", "incomer_kvar", a, b,
                      klass(value <= LABEL_PF_POS and d >= LABEL_PF_POS_MIN, value >= LABEL_PF_SUB or d <= LABEL_PF_SUB_MIN),
                      {"start_min": a, "dur_min": d, "pf": value})


def inj_demand_spike(dd, rng, start, share):
    a = int(start) - int(start) % CFG.tariff.md_interval_min
    b = a + CFG.tariff.md_interval_min
    incomer = np.sum([dd["ch"][c][a:b] for c in CHANNELS], axis=0) * (1 + UNMETERED)
    target_kva = share * CD
    extra = np.maximum(0.0, target_kva * dd["pf"][a:b] - incomer)
    dd["ch"]["sand_plant"][a:b] += extra / (1 + UNMETERED)
    return make_fault(dd, "demand_spike", "max_demand", "incomer_kw", a, b,
                      klass(target_kva >= FLOOR_KVA + LABEL_MD_POS_MARGIN_KVA, target_kva <= FLOOR_KVA - LABEL_MD_SUB_MARGIN_KVA),
                      {"start_min": a, "share_of_cd": share, "target_kva": target_kva, "floor_kva": FLOOR_KVA})


def inj_anomaly(dd, rng, channel, start, dur, delta, context):
    a, b = int(start), min(MIN_PER_DAY, int(start) + int(dur))
    dd["ch"][channel][a:b] += delta
    excess = np.zeros(MIN_PER_DAY)
    excess[a:b] = delta
    d = b - a
    pos_kw, sub_kw = ((LABEL_ANOM_NIGHT_POS_KW, LABEL_ANOM_NIGHT_SUB_KW) if context == "night_zero_base"
                      else (LABEL_ANOM_SHIFT_POS_KW, LABEL_ANOM_SHIFT_SUB_KW))
    return make_fault(dd, f"anomaly_{channel}", "anomaly", channel, a, b,
                      klass(delta >= pos_kw and d >= LABEL_ANOM_POS_MIN, delta <= sub_kw or d <= LABEL_ANOM_SUB_MIN),
                      {"start_min": a, "dur_min": d, "delta_kw": delta, "context": context}, excess)


INJECTORS = {"offshift_compressor": inj_offshift_compressor, "night_lighting": inj_night_lighting,
             "cooling_overrun": inj_cooling_overrun, "cooling_idle_day": inj_cooling_idle_day,
             "low_pf": inj_low_pf, "demand_spike": inj_demand_spike, "anomaly": inj_anomaly}


def hold_fault(dd, index, hold):
    if index >= len(dd["heats"]):
        raise ValueError("long-hold heat did not fit in the day")
    h = dd["heats"][index]
    a, b = h["melt_end_min"], h["end_min"]
    excess = np.zeros(MIN_PER_DAY)
    excess[a + PRACTICE_HOLD:b] = h["hold_kw"]
    return make_fault(dd, "long_hold", "furnace_holding", "furnace", a, b,
                      klass(hold >= LABEL_HOLD_POS_MIN, hold <= LABEL_HOLD_SUB_MIN),
                      {"heat_no": h["heat_no"], "hold_min": hold, "hold_kw": h["hold_kw"]}, excess)


def leak_fault(dd, share):
    return make_fault(dd, "air_leak", "compressor_leak", "compressor", SHIFT[0], SHIFT[1],
                      klass(share >= LABEL_LEAK_POS, share <= LABEL_LEAK_SUB),
                      {"leak_share": share, "leak_kw": dd["leak_kw"]})


def peak_fault(dd, k):
    moved = dd["heats"][-k:] if k <= len(dd["heats"]) else []
    if not moved or moved[0]["start_min"] < EVENING_PEAK:
        raise ValueError("moved heats did not land in the evening peak")
    normal_rate = CFG.tariff.energy_rs_per_unit * (CFG.tariff.multiplier_of("normal") or 1.0)
    idx = pd.date_range(dd["day"], periods=MIN_PER_DAY, freq="min")
    premium = tariff_rate(idx, dd["pf"]) - normal_rate
    furnace = dd["ch"]["furnace"]
    rs = sum(float((furnace[h["start_min"]:h["end_min"]] * premium[h["start_min"]:h["end_min"]]).sum() / 60) for h in moved)
    return make_fault(dd, "peak_melting", "peak_melting", "furnace", moved[0]["start_min"], moved[-1]["end_min"],
                      "positive", {"moved_heats": k, "n_heats": len(dd["heats"])}, truth_rs=rs)


def peak_scorable(dd, faults) -> bool:
    """Peak truth is known only when no heat touches a peak band, or we moved heats there."""
    if any(f["detective"] == "peak_melting" for f in faults):
        return True
    return not (dd["ch"]["furnace"][band_minutes("peak")] > 0).any()


def to_frame(days, rng, noise) -> pd.DataFrame:
    idx = pd.date_range(days[0]["day"], periods=MIN_PER_DAY * len(days), freq="min", name="ts")
    data = np.column_stack([np.concatenate([d["ch"][c] for d in days]) for c in CHANNELS])
    kw = data.sum(axis=1) * (1 + UNMETERED)
    pf = np.clip(np.concatenate([d["pf"] for d in days]), 0.5, 1.0)
    full = np.column_stack([data, kw, kw * np.tan(np.arccos(pf))])
    if noise:
        full = np.maximum(full * (1 + rng.normal(0, noise, full.shape)), 0.0)
    return pd.DataFrame(full, index=idx, columns=list(ALL_COLUMNS))


def apply_dropout(frame, rng, mode, faults, day):
    n = len(frame)
    nan = np.zeros(n, dtype=bool)
    if mode == "short":
        for s in np.flatnonzero(rng.random(n) < 0.003):
            nan[s:s + _int(rng, (1, 5))] = True
    elif mode == "long_random":
        length = _int(rng, (30, 90))
        s = int(rng.integers(0, n - length))
        nan[s:s + length] = True
    elif mode == "long_at_fault":
        s = int((faults[0]["start"] - day) / pd.Timedelta(minutes=1)) + 5 if faults else int(rng.integers(0, n - 40))
        nan[s:min(n, s + 40)] = True
    elif mode != "none":
        raise ValueError(f"unknown dropout mode {mode!r}")
    if nan.any():
        frame.iloc[nan, :] = np.nan
    return [(int(a), int(b)) for a, b in runs(nan)]


_HISTORY: dict = {}


def history(seed, base, test_day, noise):
    """34 clean days before the test day (cached): 4-5 heats inside 10:00-18:00, Sundays off."""
    key = (seed, base, test_day.isoformat(), noise)
    if key not in _HISTORY:
        rng = rng_for(seed, "history", base, test_day.isoformat(), noise)
        days = []
        for k in range(HISTORY_DAYS, 0, -1):
            day = test_day - pd.Timedelta(days=k)
            days.append(plant_day(rng, day, {"n_heats": int(rng.integers(4, 6)), "first_start": 600}))
        frame = to_frame(days, rng, noise)
        truth = [h for d in days for h in d["heats"]]
        logs, _ = make_logs(rng, truth, LOG_PROFILES["normal"])
        _HISTORY[key] = (frame, truth, logs)
    return _HISTORY[key]


def _evidence(f):
    return [(pd.Timestamp(e.start), pd.Timestamp(e.end), e.channel) for e in f.evidence]


def classify(findings, faults, scorable):
    rows = []
    for f in findings:
        ev = _evidence(f)
        def hits(flt):
            return any(ch == flt["channel"] and s < flt["end"] and e > flt["start"] for s, e, ch in ev)
        same = [k for k, flt in enumerate(faults) if flt["detective"] == f.detective and hits(flt)]
        cross = [k for k, flt in enumerate(faults) if flt["detective"] != f.detective and hits(flt)]
        if same:
            cls = "match"
        elif cross:
            cls = "cross_rule"
        elif f.detective == "peak_melting" and not scorable:
            cls = "unscored"
        else:
            cls = "false_alarm"
        rows.append({"id": f.id, "detective": f.detective, "channel": f.channel, "root_cause": f.root_cause,
                     "severity": f.severity, "kind": f.kind, "cls": cls,
                     "matched_faults": [faults[k]["kind"] for k in (same or cross)],
                     "rs_per_occurrence": f.to_confirm_rs if f.kind == "question" else f.params.get("rs_per_occurrence"), "rs_per_month": f.rs_per_month,
                     "kwh": f.params.get("kwh"), "start": ev[0][0].isoformat() if ev else None,
                     "end": ev[-1][1].isoformat() if ev else None,
                     "evidence_minutes": float(sum((e - s) / pd.Timedelta(minutes=1) for s, e, _ in ev)),
                     "_same": same, "_params": f.params})
    for k, flt in enumerate(faults):
        matches = [r for r in rows if k in r["_same"]]
        flt["detected"] = bool(matches)
        flt["n_findings"] = len(matches)
        flt["cross_rule_findings"] = sorted({r["detective"] for r in rows if r["cls"] == "cross_rule" and
                                             flt["kind"] in r["matched_faults"]})
        if not matches:
            continue
        p = matches[0]["_params"]
        if flt["truth_kwh"] and matches[0]["kwh"] is not None and flt["detective"] in ENERGY_DETECTIVES:
            flt["kwh_err_pct"] = (float(matches[0]["kwh"]) - flt["truth_kwh"]) / flt["truth_kwh"] * 100
        if flt["truth_rs"] and matches[0]["rs_per_occurrence"] is not None and flt["detective"] in ENERGY_DETECTIVES + ("peak_melting",):
            flt["rs_err_pct"] = (float(matches[0]["rs_per_occurrence"]) - flt["truth_rs"]) / flt["truth_rs"] * 100
        if flt["detective"] == "compressor_leak" and p.get("leak_pct") is not None:
            flt["leak_err_pp"] = float(p["leak_pct"]) - flt["params"]["leak_share"] * 100
        if flt["detective"] == "max_demand" and p.get("max_kva") is not None:
            flt["max_kva_err"] = float(p["max_kva"]) - flt["params"]["target_kva"]
    for r in rows:
        r.pop("_same")
        r.pop("_params")
    return rows


def run_detective_scenario(spec: dict) -> dict:
    try:
        return _run_detective_scenario(spec)
    except Exception as exc:  # reported as a harness error, never dropped
        return {"id": spec["id"], "family": spec["family"], "overlay": spec["overlay"], "error": f"{type(exc).__name__}: {exc}"}


def _run_detective_scenario(spec: dict) -> dict:
    seed = spec["seed"]
    test_day = WEEKDAY if spec["day"] == "weekday" else SUNDAY
    hist_frame, _, hist_logs = history(seed, spec["base"], test_day, spec["noise"])
    rng = rng_for(seed, "detective", spec["id"])
    plan = dict(spec["plan"])
    dd = plant_day(rng, test_day, plan)
    faults = []
    for index, hold in plan.get("hold_override", {}).items():
        faults.append(hold_fault(dd, int(index), hold))
    if "leak_share" in plan:
        faults.append(leak_fault(dd, float(plan["leak_share"])))
    if plan.get("move_last_k"):
        faults.append(peak_fault(dd, int(plan["move_last_k"])))
    for f in spec["faults"]:
        faults.append(INJECTORS[f["type"]](dd, rng, **f["args"]))
    scorable = peak_scorable(dd, faults)
    frame = to_frame([dd], rng, spec["noise"])
    gaps = apply_dropout(frame, rng, spec["dropout"], faults, test_day)
    readings = pd.concat([hist_frame, frame])
    test_logs, _ = make_logs(rng, dd["heats"], LOG_PROFILES[spec["logs"]])
    logs = pd.concat([hist_logs, test_logs], ignore_index=True)
    heats = match_heat_log(detect_heats(readings["furnace"], RATED), logs)
    t0 = time.perf_counter()
    findings = run_detectives(readings, heats, CFG, test_day, test_day + pd.Timedelta(days=1))
    seconds = time.perf_counter() - t0
    rows = classify(findings, faults, scorable)
    day_det = heats.loc[(heats.start >= test_day) & (heats.start < test_day + pd.Timedelta(days=1))]
    heat_score, _ = score_heats(truth_frame(dd["heats"]), day_det)
    return {"id": spec["id"], "family": spec["family"], "tag": spec["tag"], "overlay": spec["overlay"],
            "rep": spec["rep"], "base": spec["base"], "day": spec["day"], "plan_name": spec["plan_name"],
            "noise": spec["noise"], "dropout": spec["dropout"], "logs": spec["logs"],
            "planned_heats": dd["planned_heats"], "heats_on_day": len(dd["heats"]), "peak_scorable": scorable,
            "gaps": gaps, "detector_seconds": seconds,
            "day_heat_detection": {k: heat_score[k] for k in ("n_true", "n_detected", "tp", "fp", "fn", "merges", "splits")},
            "faults": [{k: (v.isoformat() if isinstance(v, pd.Timestamp) else v) for k, v in flt.items()} for flt in faults],
            "findings": rows}


def detective_scenarios(scale: dict, seed: int) -> list[dict]:
    out = []

    def F(kind, **args):
        return {"type": kind, "args": args}

    def add(family, tag, rep, plan="n5", faults=(), day="weekday", noise=0.02, dropout="none",
            logs="normal", overlay="standard", extra_plan=None):
        p = dict(PRESETS[plan])
        p.update(extra_plan or {})
        out.append({"id": f"{family}:{tag}:{overlay}:r{rep}", "seed": seed, "family": family, "tag": tag,
                    "rep": rep, "base": rep % N_BASES, "plan_name": plan, "plan": p, "faults": list(faults),
                    "day": day, "noise": noise, "dropout": dropout, "logs": logs, "overlay": overlay})

    for rep in range(scale["clean_reps"]):
        for prod in ("weekday_holiday", "n3", "n5", "n8", "n10", "sunday"):
            for noise in (0.02, 0.05):
                for dropout in ("none", "short", "long_random"):
                    add("clean", f"{prod}|noise{noise:g}|{dropout}", rep,
                        plan="n0" if prod in ("weekday_holiday", "sunday") else prod,
                        day="sunday" if prod == "sunday" else "weekday", noise=noise, dropout=dropout, overlay="clean")
    for rep in range(scale["det_reps"]):
        for start, durs in ((22 * 60, (10, 20, 30, 45, 90, 120)), (0, (10, 20, 30, 45, 90, 240, 360))):
            for d in durs:
                add("offshift_compressor", f"start{start}|dur{d}", rep, faults=[F("offshift_compressor", start=start, dur=d)])
        add("offshift_compressor_sunday", "dur1440", rep, plan="n0", day="sunday",
            faults=[F("offshift_compressor", start=0, dur=1440)])
        for delta in (1.0, 2.5, 4.0, 10.0):
            for d in (20, 45, 180):
                add("night_lighting", f"delta{delta:g}|dur{d}", rep, faults=[F("night_lighting", start=60, dur=d, delta=delta)])
        for x in (10, 20, 35, 60, 180):
            add("cooling_overrun", f"extra{x}", rep, faults=[F("cooling_overrun", extra=x)])
        for d in (20, 120, 600):
            add("cooling_idle_day", f"sunday|dur{d}", rep, plan="n0", day="sunday",
                faults=[F("cooling_idle_day", start=0, dur=d)])
        for hold in (10, 14, 18, 22, 30, 45, 60):
            add("long_hold", f"hold{hold}", rep, extra_plan={"hold_override": {1: hold}})
        for v in (0.97, 0.96, 0.955, 0.95, 0.94, 0.92):
            for d in (10, 30, 120, 480):
                add("low_pf", f"pf{v:g}|dur{d}", rep, faults=[F("low_pf", start=660, dur=d, value=v)])
        for s in (0.86, 0.89, 0.91, 0.93, 0.96, 1.0):
            add("demand_spike", f"share{s:g}", rep, faults=[F("demand_spike", start=660, share=s)])
        for delta in (3.0, 6.0, 10.0, 30.0):
            for d in (20, 45, 120):
                add("anomaly_office_night", f"delta{delta:g}|dur{d}", rep,
                    faults=[F("anomaly", channel="office", start=120, dur=d, delta=delta, context="night_zero_base")])
        for delta in (10.0, 25.0, 40.0, 80.0):
            for d in (20, 60):
                add("anomaly_fettling_shift", f"delta{delta:g}|dur{d}", rep,
                    faults=[F("anomaly", channel="fettling", start=900, dur=d, delta=delta, context="shift_base")])
        for share in (0.10, 0.15, 0.18, 0.22, 0.30, 0.40):
            add("compressor_leak", f"leak{share:g}", rep, extra_plan={"leak_share": share})
        for plan in ("n4", "n5"):
            for k in (1, 2, 3):
                add("peak_melting", f"{plan}|k{k}", rep, plan=plan, extra_plan={"move_last_k": k})
    strong = {
        "offshift_compressor": {"faults": [F("offshift_compressor", start=0, dur=240)]},
        "night_lighting": {"faults": [F("night_lighting", start=60, dur=180, delta=10.0)]},
        "cooling_overrun": {"faults": [F("cooling_overrun", extra=60)]},
        "long_hold": {"extra_plan": {"hold_override": {1: 45}}},
        "low_pf": {"faults": [F("low_pf", start=660, dur=120, value=0.94)]},
        "demand_spike": {"faults": [F("demand_spike", start=660, share=0.96)]},
        "anomaly_office_night": {"faults": [F("anomaly", channel="office", start=120, dur=120, delta=10.0, context="night_zero_base")]},
        "compressor_leak": {"extra_plan": {"leak_share": 0.30}},
        "peak_melting": {"extra_plan": {"move_last_k": 2}},
    }
    overlays = {"noise_5pct": {"noise": 0.05}, "short_dropouts": {"dropout": "short"},
                "long_gap_in_fault": {"dropout": "long_at_fault"}, "bad_logs": {"logs": "bad"},
                "high_production_n10": {"plan": "n10"}}
    for rep in range(scale["det_reps"]):
        for family, kw in strong.items():
            for overlay, okw in overlays.items():
                if overlay == "high_production_n10" and family == "peak_melting":
                    continue
                add(family, "strong", rep, overlay=overlay, **kw, **okw)
    if scale.get("det_limit"):
        seen, limited = Counter(), []
        for s in out:
            if s["overlay"] in ("standard", "clean") and seen[s["family"]] < scale["det_limit"]:
                seen[s["family"]] += 1
                limited.append(s)
        out = limited
    return out


# --------------------------------------------------------------------------- aggregation

def _rate(faults):
    n = len(faults)
    k = sum(1 for f in faults if f["detected"])
    return {"n": n, "detected": k, "rate": ratio(k, n), "ci": wilson(k, n)}


def aggregate_detectives(results: list[dict]) -> dict:
    ok = [r for r in results if "error" not in r]
    errors = [{"id": r["id"], "error": r["error"]} for r in results if "error" in r]
    pairs = [(r, f) for r in ok for f in r["faults"]]
    findings = [(r, x) for r in ok for x in r["findings"]]
    recall = {d: _rate([f for r, f in pairs if f["detective"] == d and f["cls"] == "positive" and r["overlay"] == "standard"])
              for d in DETECTIVES}
    by_class = {d: {c: _rate([f for r, f in pairs if f["detective"] == d and f["cls"] == c and r["overlay"] == "standard"])
                    for c in CLASSES} for d in DETECTIVES}
    overlays = sorted({r["overlay"] for r in ok} - {"clean"})
    by_overlay = {ov: {d: _rate([f for r, f in pairs if f["detective"] == d and f["cls"] == "positive" and r["overlay"] == ov])
                       for d in DETECTIVES} for ov in overlays}
    precision = {}
    for d in DETECTIVES:
        counts = Counter(x["cls"] for _, x in findings if x["detective"] == d)
        tp, fp = counts["match"], counts["false_alarm"]
        precision[d] = {"match": tp, "false_alarm": fp, "cross_rule": counts["cross_rule"],
                        "unscored": counts["unscored"], "precision": ratio(tp, tp + fp), "ci": wilson(tp, tp + fp)}
    clean = [r for r in ok if r["family"] == "clean"]
    per_det = {}
    for d in DETECTIVES:
        fa = [(r, x) for r in clean for x in r["findings"] if x["detective"] == d and x["cls"] == "false_alarm"]
        days = len({r["id"] for r, _ in fa})
        per_det[d] = {"false_alarms": len(fa), "days_with_false_alarm": days, "day_rate": ratio(days, len(clean)),
                      "ci": wilson(days, len(clean)),
                      "rs_per_month_claimed": float(sum(x["rs_per_month"] or 0 for _, x in fa)),
                      "critical": sum(1 for _, x in fa if x["severity"] == "critical"),
                      "examples": sorted({r["tag"] for r, _ in fa})[:8]}
    conditions = {}
    for key, getter in (("production", lambda r: r["tag"].split("|")[0]), ("noise", lambda r: r["noise"]),
                        ("dropout", lambda r: r["dropout"])):
        groups = defaultdict(list)
        for r in clean:
            groups[str(getter(r))].append(r)
        conditions[key] = {g: {"days": len(rs), "days_with_any_false_alarm": sum(1 for r in rs if any(x["cls"] == "false_alarm" for x in r["findings"])),
                               "false_alarms": sum(1 for r in rs for x in r["findings"] if x["cls"] == "false_alarm"),
                               "unscored_peak": sum(1 for r in rs for x in r["findings"] if x["cls"] == "unscored")}
                           for g, rs in sorted(groups.items())}
    unscored_clean = sum(1 for r in clean for x in r["findings"] if x["cls"] == "unscored")
    all_fa = [x for r in clean for x in r["findings"] if x["cls"] == "false_alarm"]
    clean_summary = {"days": len(clean), "days_with_any_false_alarm": sum(1 for r in clean if any(x["cls"] == "false_alarm" for x in r["findings"])),
                     "false_alarms": len(all_fa), "unscored_peak_findings": unscored_clean,
                     "placebo_rs_per_month_claimed": float(sum(x["rs_per_month"] or 0 for x in all_fa if x["kind"] == "opportunity")),
                     "placebo_risk_rs_per_month": float(sum(x["rs_per_month"] or 0 for x in all_fa if x["kind"] == "risk")),
                     "per_detective": per_det, "by_condition": conditions}
    sens = defaultdict(list)
    for r, f in pairs:
        if r["overlay"] == "standard":
            sens[(r["family"], r["tag"])].append(f)
    sensitivity = []
    for (family, tag), fs in sorted(sens.items()):
        sensitivity.append({"family": family, "tag": tag, "detective": fs[0]["detective"],
                            "classes": sorted({f["cls"] for f in fs}), **_rate(fs)})
    pricing = {}
    for d in DETECTIVES:
        fs = [f for r, f in pairs if f["detective"] == d and f["cls"] == "positive" and f["detected"]]
        pricing[d] = {"kwh_abs_err_pct": dist([abs(f["kwh_err_pct"]) for f in fs if "kwh_err_pct" in f]),
                      "kwh_signed_err_pct": dist([f["kwh_err_pct"] for f in fs if "kwh_err_pct" in f]),
                      "rs_abs_err_pct": dist([abs(f["rs_err_pct"]) for f in fs if "rs_err_pct" in f]),
                      "rs_signed_err_pct": dist([f["rs_err_pct"] for f in fs if "rs_err_pct" in f])}
    pricing["compressor_leak"]["leak_share_err_pp"] = dist([f["leak_err_pp"] for r, f in pairs if "leak_err_pp" in f])
    pricing["max_demand"]["max_kva_err"] = dist([f["max_kva_err"] for r, f in pairs if "max_kva_err" in f])
    cross = Counter()
    cross_rs = defaultdict(float)
    for _, x in findings:
        if x["cls"] == "cross_rule":
            key = (x["detective"], x["channel"], ",".join(x["matched_faults"]))
            cross[key] += 1
            cross_rs[key] += float(x["rs_per_month"] or 0)
    noncl = [(r, x) for r, x in findings if r["family"] != "clean" and x["cls"] == "false_alarm"]
    collateral = Counter((r["family"], x["detective"], x["channel"]) for r, x in noncl)
    day_heats = Counter()
    for r in ok:
        for k, v in r["day_heat_detection"].items():
            day_heats[k] += v
    return {"scenarios": len(results), "harness_errors": errors, "recall_standard_positive": recall,
            "detection_by_class": by_class, "recall_by_overlay": by_overlay, "precision": precision,
            "clean": clean_summary, "sensitivity": sensitivity, "pricing": pricing,
            "cross_rule": [{"detective": k[0], "channel": k[1], "injected": k[2], "count": n, "rs_per_month_sum": cross_rs[k]}
                           for k, n in cross.most_common()],
            "false_alarms_on_fault_days": [{"family": k[0], "detective": k[1], "channel": k[2], "count": n}
                                           for k, n in collateral.most_common()],
            "test_day_heat_detection": dict(day_heats),
            "detector_seconds": dist([r["detector_seconds"] for r in ok])}


def evaluate_targets(res: dict) -> list[dict]:
    """Acceptance targets declared in docs/STRESS_V2.md before the first run."""
    out = []

    def add(tid, text, passed, value):
        out.append({"id": tid, "target": text, "passed": passed, "value": value})

    fams = res.get("heats", {}).get("families", {})
    b = fams.get("baseline")
    if b:
        add("H1", "Heat detection, baseline: precision >= 0.97 and recall >= 0.97",
            (b["precision"] or 0) >= 0.97 and (b["recall"] or 0) >= 0.97,
            {"precision": b["precision"], "recall": b["recall"]})
        add("H2", "Heat detection, baseline: median |kWh error| <= 1.5%",
            b["abs_kwh_err_pct"]["median"] is not None and b["abs_kwh_err_pct"]["median"] <= 1.5, b["abs_kwh_err_pct"]["median"])
    c = fams.get("clean_shift_no_heats")
    if c:
        add("H3", "Clean shifts (no heats, 1-2 min blips): zero detected heats", c["n_detected"] == 0, c["n_detected"])
    noisy = {k: v for k, v in fams.items() if k.startswith("noise_") and float(k.split("_")[1]) <= 0.05}
    if noisy:
        add("H4", "Noise <= 5%: precision and recall >= 0.95 in every noise family",
            all((v["precision"] or 0) >= 0.95 and (v["recall"] or 0) >= 0.95 for v in noisy.values()),
            {k: [v["precision"], v["recall"]] for k, v in noisy.items()})
    logs = res.get("logs", {}).get("families", {})
    tight = [logs[k] for k in ("jitter_sd2", "jitter_sd5") if k in logs]
    if tight:
        add("L1", "Log matching, jitter sd <= 5 min: label accuracy >= 0.98",
            all((v["label_accuracy"] or 0) >= 0.98 for v in tight), [v["label_accuracy"] for v in tight])
    if logs:
        n = sum(v["counts"].get("typo_sec_computed", 0) for v in logs.values())
        add("L2", "A x10 tonnage typo never produces a SEC value", n == 0, n)
    det = res.get("detectives")
    if det:
        for d, v in det["recall_standard_positive"].items():
            if v["n"]:
                add(f"D1.{d}", f"{d}: positive-class recall >= 0.90 (standard conditions)", v["rate"] >= 0.90, v["rate"])
        if det["clean"]["days"]:
            for d, v in det["clean"]["per_detective"].items():
                add(f"D2.{d}", f"{d}: clean-day false-alarm day rate <= 5%", v["day_rate"] <= 0.05, v["day_rate"])
            crit = sum(v["critical"] for v in det["clean"]["per_detective"].values())
            add("D3", "No critical false alarm on any clean day", crit == 0, crit)
        for d in ENERGY_DETECTIVES:
            med = det["pricing"][d]["kwh_abs_err_pct"]["median"]
            if med is not None:
                add(f"D4.{d}", f"{d}: median |kWh error| <= 10% on detected positive faults", med <= 10, med)
        add("E1", "No harness errors", not det["harness_errors"], len(det["harness_errors"]))
    return out


# --------------------------------------------------------------------------- report

def _f(v, nd=3):
    if v is None:
        return "n/a"
    if isinstance(v, (int, np.integer)):
        return str(int(v))
    return f"{v:.{nd}f}"


def _ci(ci, nd=3):
    return "" if not ci else f" [{ci[0]:.{nd}f}, {ci[1]:.{nd}f}]"


def _d(d, nd=2):
    return "n/a" if not d or d.get("n", 0) == 0 else f"{d['median']:.{nd}f} / {d['p95']:.{nd}f}"


def render_markdown(res: dict) -> str:
    meta = res["meta"]
    L = [f"Generated {meta['generated_at']} by `scripts/stress_v2.py --scale {meta['scale']}` "
         f"(seed {meta['seed']}, commit `{meta['git']['commit']}`{' + uncommitted engine changes' if meta['git']['dirty_engine'] else ''}, "
         f"Python {meta['python']}, numpy {meta['numpy']}, pandas {meta['pandas']}, scipy {meta['scipy']}). "
         f"Runtime {meta['runtime_s']:.0f} s. Full numbers: `docs/stress_v2.json`.", ""]
    drift = meta["engine_constants"]["drift"]
    if drift:
        L += [f"**Threshold drift:** engine constants differ from the values the truth labels assume: `{drift}`. "
              "Re-check the label boundaries before reading recall.", ""]
    L += ["### Acceptance targets (declared before the first run)", "", "| ID | Target | Value | Result |", "|---|---|---|---|"]
    for t in res["targets"]:
        target = t["target"].replace("|kWh error|", "absolute kWh error")
        L.append(f"| {t['id']} | {target} | `{json.dumps(clean_json(t['value']))}` | "
                 f"{'pass' if t['passed'] else ('FAIL' if t['passed'] is False else 'n/a')} |")
    L.append("")
    if "heats" in res:
        L += ["### Heat detection (`detect_heats`), our one-to-one overlap scoring", "",
              "P/R with 95% Wilson intervals. Errors are median / p95 over matched heats. kWh error is against the "
              "noise-free generated energy. The engine-score column is the engine's own `score_detection`, as a cross-check.", "",
              "| Family | Scope | True | Det | Precision | Recall | Recall (observable) | Merges | Splits | False heats/day | abs kWh err % | abs start err min | abs end err min | abs hold err min | engine P/R |",
              "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for v in res["heats"]["families"].values():
            e = v["engine_score_detection"]
            L.append(f"| {v['name']} | {v['scope']} | {v['n_true']} | {v['n_detected']} | {_f(v['precision'])}{_ci(v['precision_ci'])} | "
                     f"{_f(v['recall'])}{_ci(v['recall_ci'])} | {_f(v.get('recall_observable'))} | {v['merges']} | {v['splits']} | "
                     f"{_f(v['false_heats_per_day'], 2)} | {_d(v['abs_kwh_err_pct'])} | {_d(v['abs_start_err_min'], 1)} | "
                     f"{_d(v['abs_end_err_min'], 1)} | {_d(v['abs_hold_err_min'], 1)} | {_f(e['precision'])}/{_f(e['recall'])} |")
        L.append("")
    if "logs" in res:
        L += ["### Operator-log matching (`match_heat_log`)", "",
              "Detections come from a 1%-noise signal, so this isolates matching. Label accuracy counts detected heats whose true heat "
              "was logged and that received their own heat number. Wrong-label rate is the share of labelled heats carrying another heat's number.", "",
              "| Family | Scope | True heats | Log rows | Correct | Wrong | Unassigned (log existed) | Label accuracy | Wrong-label rate | Typos flagged | Typo SEC computed | Wrong labels with SEC | abs SEC err % (correct) |",
              "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for v in res["logs"]["families"].values():
            c = v["counts"]
            L.append(f"| {v['name']} | {v['scope']} | {v['n_true']} | {v['n_log_rows']} | {c.get('correct', 0)} | "
                     f"{c.get('wrong', 0) + c.get('false_heat_labelled', 0)} | {c.get('unassigned_with_log', 0)} | "
                     f"{_f(v['label_accuracy'])}{_ci(v['label_accuracy_ci'])} | {_f(v['wrong_label_rate'])} | "
                     f"{c.get('typo_flagged', 0)}/{c.get('typo_correct', 0)} | {c.get('typo_sec_computed', 0)} | "
                     f"{c.get('wrong_with_sec', 0)} | {_d(v['abs_sec_err_pct_correct'])} |")
        L.append("")
    det = res.get("detectives")
    if det:
        L += ["### Waste detectives (`run_detectives`, one test day after 34 clean history days)", "",
              f"{det['scenarios']} scenarios, {len(det['harness_errors'])} harness errors. Standard conditions: 2% meter noise, no "
              "dropouts, normal logs, 5 heats inside 10:00-18:00.", "",
              "| Detective | Positive recall (standard) | Borderline detected | Sub-threshold detected | Precision (all scenarios) | Match | False alarm | Cross-rule | Unscored |",
              "|---|---|---|---|---|---|---|---|---|"]
        for d in DETECTIVES:
            r, bc, p = det["recall_standard_positive"][d], det["detection_by_class"][d], det["precision"][d]
            L.append(f"| {d} | {r['detected']}/{r['n']} = {_f(r['rate'])}{_ci(r['ci'])} | "
                     f"{bc['borderline']['detected']}/{bc['borderline']['n']} | {bc['sub_threshold']['detected']}/{bc['sub_threshold']['n']} | "
                     f"{_f(p['precision'])}{_ci(p['ci'])} | {p['match']} | {p['false_alarm']} | {p['cross_rule']} | {p['unscored']} |")
        L += ["", "#### Positive-class recall under stress overlays", "",
              "| Overlay | " + " | ".join(DETECTIVES) + " |", "|---|" + "---|" * len(DETECTIVES)]
        for ov, row in det["recall_by_overlay"].items():
            L.append(f"| {ov} | " + " | ".join(f"{v['detected']}/{v['n']}" if v["n"] else "-" for v in row.values()) + " |")
        cl = det["clean"]
        L += ["", "#### Clean days (placebo: nothing injected)", "",
              f"{cl['days']} clean days; {cl['days_with_any_false_alarm']} had at least one false alarm; {cl['false_alarms']} false alarms in total; "
              f"opportunity Rs/month claimed by false alarms: {cl['placebo_rs_per_month_claimed']:.0f}; risk Rs/month: "
              f"{cl['placebo_risk_rs_per_month']:.0f}; unscored peak findings (heats in peak, no known optimum): {cl['unscored_peak_findings']}.", "",
              "| Detective | False alarms | Days with one | Day rate | Rs/month claimed | Critical | Example conditions |", "|---|---|---|---|---|---|---|"]
        for d, v in cl["per_detective"].items():
            L.append(f"| {d} | {v['false_alarms']} | {v['days_with_false_alarm']} | {_f(v['day_rate'])}{_ci(v['ci'])} | "
                     f"{v['rs_per_month_claimed']:.0f} | {v['critical']} | {', '.join(v['examples']) or '-'} |")
        L += ["", "| Condition | Value | Days | Days with false alarm | False alarms | Unscored peak |", "|---|---|---|---|---|---|"]
        for key, groups in cl["by_condition"].items():
            for g, v in groups.items():
                L.append(f"| {key} | {g} | {v['days']} | {v['days_with_any_false_alarm']} | {v['false_alarms']} | {v['unscored_peak']} |")
        L += ["", "#### Sensitivity (standard conditions)", "", "| Family | Setting | Truth class | Detected |", "|---|---|---|---|"]
        for s in det["sensitivity"]:
            tag = s["tag"].replace("|", " / ")
            L.append(f"| {s['family']} | {tag} | {', '.join(s['classes'])} | {s['detected']}/{s['n']} |")
        L += ["", "#### Pricing against injected truth (detected positive faults, median / p95)", "",
              "| Detective | abs kWh err % | signed kWh err % | abs Rs err % | signed Rs err % |", "|---|---|---|---|---|"]
        for d in DETECTIVES:
            p = det["pricing"][d]
            L.append(f"| {d} | {_d(p['kwh_abs_err_pct'])} | {_d(p['kwh_signed_err_pct'])} | {_d(p['rs_abs_err_pct'])} | {_d(p['rs_signed_err_pct'])} |")
        L += ["", f"Leak share estimate error (percentage points, median / p95): {_d(det['pricing']['compressor_leak']['leak_share_err_pp'])}. "
              f"Demand-block kVA error vs target (median / p95): {_d(det['pricing']['max_demand']['max_kva_err'])}.", ""]
        if det["cross_rule"]:
            L += ["#### Cross-rule findings (another rule fired on an injected fault)", "",
                  "| Detective | Channel | Injected fault | Count | Rs/month sum |", "|---|---|---|---|---|"]
            for c in det["cross_rule"]:
                L.append(f"| {c['detective']} | {c['channel']} | {c['injected']} | {c['count']} | {c['rs_per_month_sum']:.0f} |")
            L.append("")
        if det["false_alarms_on_fault_days"]:
            L += ["#### False alarms on fault days (not linked to the injected fault)", "",
                  "| Scenario family | Detective | Channel | Count |", "|---|---|---|---|"]
            for c in det["false_alarms_on_fault_days"]:
                L.append(f"| {c['family']} | {c['detective']} | {c['channel']} | {c['count']} |")
            L.append("")
        th = det["test_day_heat_detection"]
        L += [f"Test-day heat detection inside the detective runs: {th.get('tp', 0)} matched of {th.get('n_true', 0)} true, "
              f"{th.get('fp', 0)} false, {th.get('merges', 0)} merges, {th.get('splits', 0)} splits. "
              f"`run_detectives` seconds per call (median / p95): {_d(det['detector_seconds'])}.", ""]
        if det["harness_errors"]:
            L += ["Harness errors (scenarios not scored):", ""] + [f"- `{e['id']}`: {e['error']}" for e in det["harness_errors"][:20]] + [""]
    gaps = [t for t in res["targets"] if t["passed"] is False]
    L += ["### Measured gaps", ""]
    L += [f"- {t['id']}: {t['target']} (measured `{json.dumps(clean_json(t['value']))}`)." for t in gaps] or ["- No declared target failed in this run."]
    if det:
        for ov, row in det["recall_by_overlay"].items():
            for d, v in row.items():
                if v["n"] and v["rate"] < 0.9:
                    L.append(f"- Overlay `{ov}`: {d} positive recall {v['detected']}/{v['n']}.")
    L.append("")
    return "\n".join(L)


def write_markdown(md_path: Path, body: str):
    block = f"{MD_BEGIN}\n{body}\n{MD_END}"
    text = md_path.read_text(encoding="utf-8") if md_path.exists() else "# Stress validation v2\n\n## Results\n\n"
    if MD_BEGIN in text and MD_END in text:
        head, rest = text.split(MD_BEGIN, 1)
        _, tail = rest.split(MD_END, 1)
        text = head + block + tail
    else:
        text = text.rstrip() + "\n\n" + block + "\n"
    md_path.write_text(text, encoding="utf-8")


def git_info() -> dict:
    def run(*args):
        try:
            return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, timeout=30).stdout.strip()
        except Exception:
            return ""
    return {"commit": run("rev-parse", "HEAD") or "unknown", "dirty_engine": bool(run("status", "--porcelain", "--", "engine"))}


def run_all(scale="full", suites=("heats", "logs", "detectives"), seed=DEFAULT_SEED, json_path=DEFAULT_JSON,
            md_path=DEFAULT_MD, workers=1, log=print) -> dict:
    params = SCALES[scale]
    t0 = time.perf_counter()
    res: dict = {}
    if "heats" in suites:
        fams = {}
        for name, scope, n_heats, shape, obs in heat_families():
            fams[name] = run_heat_family(seed, name, scope, params["heat_days"], n_heats, shape, obs)
            log(f"heats {name}: P={_f(fams[name]['precision'])} R={_f(fams[name]['recall'])}")
        res["heats"] = {"days_per_family": params["heat_days"], "families": fams}
    if "logs" in suites:
        fams = {}
        for name, scope, err in log_families():
            fams[name] = run_log_family(seed, name, scope, params["log_days"], err)
            log(f"logs {name}: label accuracy={_f(fams[name]['label_accuracy'])}")
        res["logs"] = {"days_per_family": params["log_days"], "families": fams}
    if "detectives" in suites:
        specs = detective_scenarios(params, seed)
        log(f"detectives: {len(specs)} scenarios, {workers} worker(s)")
        results = []
        if workers > 1:
            from concurrent.futures import ProcessPoolExecutor
            with ProcessPoolExecutor(max_workers=workers) as pool:
                for i, r in enumerate(pool.map(run_detective_scenario, specs, chunksize=4), 1):
                    results.append(r)
                    if i % 25 == 0:
                        log(f"  {i}/{len(specs)}")
        else:
            for i, s in enumerate(specs, 1):
                results.append(run_detective_scenario(s))
                if i % 25 == 0:
                    log(f"  {i}/{len(specs)}")
        res["detectives"] = aggregate_detectives(results)
        res["detective_runs"] = results
    res["meta"] = {"generated_at": pd.Timestamp.now(tz="UTC").isoformat(timespec="seconds"), "scale": scale,
                   "scale_params": params, "seed": seed, "suites": list(suites), "git": git_info(),
                   "python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                   "scipy": __import__("scipy").__version__, "platform": platform.platform(),
                   "runtime_s": time.perf_counter() - t0, "engine_constants": engine_constants(),
                   "label_boundaries": {k: v for k, v in globals().items() if k.startswith("LABEL_")},
                   "generator": {"history_days": HISTORY_DAYS, "test_weekday": WEEKDAY.isoformat(), "test_sunday": SUNDAY.isoformat(),
                                 "comp_shift_duty": COMP_SHIFT_DUTY, "comp_cycle_min": COMP_CYCLE, "lunch_standby": LUNCH_STANDBY,
                                 "pf_noise_sd": PF_NOISE, "cool_margin_min": COOL_MARGIN}}
    res["targets"] = evaluate_targets(res)
    res = clean_json(res)
    if json_path:
        Path(json_path).parent.mkdir(parents=True, exist_ok=True)
        Path(json_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
    if md_path:
        write_markdown(Path(md_path), render_markdown(res))
    return res


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--scale", choices=sorted(SCALES), default="full")
    ap.add_argument("--suites", default="heats,logs,detectives")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--json", default=str(DEFAULT_JSON))
    ap.add_argument("--md", default=str(DEFAULT_MD))
    ap.add_argument("--no-md", action="store_true")
    ap.add_argument("--workers", type=int, default=1)
    a = ap.parse_args(argv)
    suites = tuple(s.strip() for s in a.suites.split(",") if s.strip())
    unknown = set(suites) - {"heats", "logs", "detectives"}
    if unknown:
        ap.error(f"unknown suites: {sorted(unknown)}")
    res = run_all(a.scale, suites, a.seed, a.json, None if a.no_md else a.md, a.workers)
    failed = [t["id"] for t in res["targets"] if t["passed"] is False]
    print(f"targets: {sum(t['passed'] is True for t in res['targets'])} pass, {len(failed)} fail {failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
