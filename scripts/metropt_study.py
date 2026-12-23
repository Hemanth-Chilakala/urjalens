"""Reproducible MetroPT-3 (UCI 791, CC BY 4.0) air-leak validation study.

Usage:
    python scripts/metropt_study.py path/to/metropt+3+dataset.zip

Verifies the published archive SHA-256 digest, runs the pre-registered
February-trained chronological evaluation (docs/AIR_LEAK_STUDY.md), writes
docs/air_leak_study.json, writes the compact browser dataset
web/src/airleak.json (well under 150 KB), and updates the results block in
docs/AIR_LEAK_STUDY.md. Raw data are never extracted to the repository.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

import numpy as np
import pandas as pd

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "engine"))

from urjalens.air_health import (  # noqa: E402
    DEFAULT_PERSISTENCE_HOURS,
    DEFAULT_ROLLING_RULE,
    POWER_FEATURE_SPECS,
    PRESSURE_EXTRA_SPECS,
    FailureWindow,
    NumpyIsolationForest,
    RobustFeatureScorer,
    apply_persistence,
    detect_rolling_duty_leaks,
    evaluate_detector,
    extract_hourly_features,
    fit_state_thresholds,
    reindex_hourly,
    rolling_duty_delta_score,
    summarize_supervisor_alarms,
)
from urjalens.config import DEFAULT  # noqa: E402

EXPECTED_SHA256 = "aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a"
EXPECTED_MD5 = "c6fb0621aaa9230f90b2924f6f4ef774"
CSV_MEMBER = "MetroPT3(AirCompressor).csv"
TRAIN_END = pd.Timestamp("2020-03-01 00:00:00")

LOCKED_RULE_PATH = REPO / "engine/urjalens/air_health.py"
LOCKED_RULE_SHA256 = "bbbe3a0cbcbaa9414c6af1c2aa723e349844db194e0b9b8d6466e9be264937ac"
LOCKED_TIMESTAMP_UTC = "2026-12-23T01:04:43Z"
EXPECTED_HOLDOUT_MD5 = "83c713c0f8a6c2f24418cca999b2a8eb"
HOLDOUT_CAL_END = pd.Timestamp("2022-02-01 00:00:00")

HOLDOUT_FAILURES: tuple[FailureWindow, ...] = (
    FailureWindow(
        id="H1",
        source_nr="Failure 1",
        start=pd.Timestamp("2022-02-28 21:53:00"),
        end=pd.Timestamp("2022-03-01 02:00:00"),
        label="Air Leak (Clients)",
        report_note="In-scope air leak: ruptured pipe feeding brakes/suspension; 14,820 rows.",
    ),
    FailureWindow(
        id="H2",
        source_nr="Failure 2",
        start=pd.Timestamp("2022-03-23 14:54:00"),
        end=pd.Timestamp("2022-03-23 15:24:00"),
        label="Air Leak (Air Dryer)",
        report_note="In-scope air leak: drain pilot valve malfunction (paper notes drops 12:00-14:00); 1,800 rows.",
    ),
    FailureWindow(
        id="H3",
        source_nr="Failure 3",
        start=pd.Timestamp("2022-05-30 12:00:00"),
        end=pd.Timestamp("2022-06-02 06:18:00"),
        label="Oil Leak (Compressor)",
        report_note="Out-of-scope: oil leak (not an air leak); reported separately; 281,800 rows.",
    ),
)
HOLDOUT_IN_SCOPE_IDS = ("H1", "H2")

FAILURES: tuple[FailureWindow, ...] = (
    FailureWindow(
        id="F1",
        source_nr="#1",
        start=pd.Timestamp("2020-04-18 00:00:00"),
        end=pd.Timestamp("2020-04-18 23:59:00"),
        label="Air leak",
        report_note="",
    ),
    FailureWindow(
        id="F2",
        source_nr="#1 (sic)",
        start=pd.Timestamp("2020-05-29 23:30:00"),
        end=pd.Timestamp("2020-05-30 06:00:00"),
        label="Air Leak",
        report_note="Maintenance on 30Apr at 12:00 (sic; likely 30 May)",
    ),
    FailureWindow(
        id="F3",
        source_nr="#3",
        start=pd.Timestamp("2020-06-05 10:00:00"),
        end=pd.Timestamp("2020-06-07 14:30:00"),
        label="Air Leak",
        report_note="Maintenance on 8Jun at 16:00",
    ),
    FailureWindow(
        id="F4",
        source_nr="#4",
        start=pd.Timestamp("2020-07-15 14:30:00"),
        end=pd.Timestamp("2020-07-15 19:00:00"),
        label="Air Leak",
        report_note="Maintenance on 16Jul at 00:00",
    ),
)

OUT_JSON = REPO / "docs/air_leak_study.json"
OUT_WEB = REPO / "web/src/airleak.json"
OUT_MD = REPO / "docs/AIR_LEAK_STUDY.md"


def verify_archive(path: Path) -> dict:
    with path.open("rb") as fh:
        sha256 = hashlib.file_digest(fh, "sha256").hexdigest()
    with path.open("rb") as fh:
        md5 = hashlib.file_digest(fh, "md5").hexdigest()
    if sha256 != EXPECTED_SHA256:
        raise ValueError(f"SHA-256 mismatch: expected {EXPECTED_SHA256}, got {sha256}")
    return {"bytes": path.stat().st_size, "sha256": sha256, "md5": md5}


def load_metropt(archive: Path) -> pd.DataFrame:
    with zipfile.ZipFile(archive) as zf:
        with zf.open(CSV_MEMBER) as fh:
            df = pd.read_csv(
                fh,
                usecols=["timestamp", "Motor_current", "TP3", "DV_eletric"],
                parse_dates=["timestamp"],
            )
    return df


def _round_or_none(v: float, digits: int) -> float | None:
    if v is None or not np.isfinite(v):
        return None
    return round(float(v), digits)


def _fmt_rs_in(value: float) -> str:
    digits = str(int(round(abs(value))))
    tail, head = digits[-3:], digits[:-3]
    parts = []
    while head:
        parts.insert(0, head[-2:])
        head = head[:-2]
    return ("-" if value < 0 else "") + "Rs " + ",".join(parts + [tail])


def _markdown_results(study: dict) -> str:
    lines = [
        "All figures below were generated deterministically by `scripts/metropt_study.py` using the locked February 2020 calibration (`threshold = Feb p99`, 2 consecutive valid calendar hours).",
        "",
        "### Model comparison (March–August 2020 test period)",
        "",
        f"Test span: `{study['split']['test_start']}` to `{study['split']['test_end']}` "
        f"({study['split']['test_valid_hours']:,} valid hours across {study['split']['test_calendar_hours']:,} calendar hours; "
        f"{study['models']['power_only']['healthy_valid_hours']:,} healthy valid hours = "
        f"{study['models']['power_only']['healthy_observed_weeks']:.2f} observed weeks outside the `[−48 h, +24 h]` failure buffers).",
        "",
        "| Model | Threshold (Feb p99) | Detected (warn zone) | Detected (during) | False-alarm episodes | FA / obs week | FA / cal week | FA hours / obs week | Healthy alarm share |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    labels = [
        ("always_normal", "Always normal (baseline A)"),
        ("fixed_duty", "Fixed duty threshold (baseline B)"),
        ("power_only", "Power-only explainable (CT only)"),
        ("power_pressure", "Power + pressure (TP3)"),
        ("isolation_forest", "Isolation Forest (power-only, numpy)"),
        ("rolling_delta_10pp", "Rolling 28 d duty delta >= +10 pp"),
    ]
    for key, label in labels:
        m = study["models"][key]
        thr = "n/a" if m["threshold"] is None else f"{m['threshold']:.3f}"
        lines.append(
            f"| {label} | {thr} | {m['detected_count']}/{m['failure_count']} | {m['detected_during_count']}/{m['failure_count']} | "
            f"{m['false_alarm_episodes']} | {m['fa_episodes_per_obs_week']:.2f} | {m['fa_episodes_per_cal_week']:.2f} | "
            f"{m['fa_hours_per_obs_week']:.2f} | {m['healthy_alarm_share']*100:.2f}% |"
        )

    lines += [
        "",
        "### Failure-by-failure results (Power-only explainable, locked Feb p99)",
        "",
        "| Failure | Reported window | Mean duty | Result | Early? | During? | First alarm | Lead time (h, + = before) | Alarm h in zone | Peak score |",
        "|---|---|---:|---|---|---|---:|---:|---:|---:|",
    ]
    for f in study["models"]["power_only"]["failures"]:
        status = "Detected" if f["detected"] else "Missed"
        lead = "—" if f["lead_hours"] is None else f"{f['lead_hours']:+.1f}"
        first = "—" if f["first_alarm"] is None else f["first_alarm"][:16].replace("T", " ")
        mduty = "—" if f["mean_duty_during_pct"] is None else f"{f['mean_duty_during_pct']:.1f}%"
        peak = "—" if f["peak_score_in_warning_zone"] is None else f"{f['peak_score_in_warning_zone']:.2f}"
        lines.append(
            f"| {f['id']} ({f['source_nr']}) | `{f['start'][:16].replace('T',' ')}` – `{f['end'][:16].replace('T',' ')}` | "
            f"{mduty} | {status} | {'yes' if f['detected_early'] else 'no'} | {'yes' if f['detected_during'] else 'no'} | "
            f"{first} | {lead} | {f['alarm_hours_in_warning_zone']} | {peak} |"
        )

    lines += [
        "",
        "### Failure-by-failure comparison across detectors",
        "",
        "| Failure | Fixed duty | Power-only | Power + pressure | Isolation Forest | Rolling +10 pp |",
        "|---|---|---|---|---|---|",
    ]
    for idx, f in enumerate(study["models"]["power_only"]["failures"]):
        cells = []
        for k in ("fixed_duty", "power_only", "power_pressure", "isolation_forest", "rolling_delta_10pp"):
            rf = study["models"][k]["failures"][idx]
            if rf["detected"]:
                cells.append(f"Detected ({rf['lead_hours']:+.1f} h)")
            else:
                cells.append("Missed")
        lines.append(f"| {f['id']} | " + " | ".join(cells) + " |")

    lines += [
        "",
        "### What drove power-only detections (mean component z-score during failure window)",
        "",
        "| Failure | Duty z | Starts/h z | Load cycle z | Short off-time z |",
        "|---|---:|---:|---:|---:|",
    ]
    for drv in study["failure_drivers"]:
        lines.append(
            f"| {drv['id']} | {drv['duty']:.2f} | {drv['starts_per_h']:.2f} | "
            f"{drv['mean_load_cycle_s']:.2f} | {drv['mean_off_s']:.2f} |"
        )

    lines += [
        "",
        "### Illustrative foundry cost translation (NOT Porto train savings)",
        "",
        f"Using `engine/urjalens/config.py` (`{DEFAULT.plant.shift_end_hour - DEFAULT.plant.shift_start_hour} h/day`, "
        f"`{DEFAULT.loads.compressor_prod_air_kw:g} kW` loaded / `{DEFAULT.loads.compressor_prod_air_kw - DEFAULT.loads.compressor_unload_kw:g} kW` above unload, "
        f"`{DEFAULT.plant.production_days_per_year}` days/yr, `Rs {DEFAULT.tariff.energy_rs_per_unit:.2f}/kWh` TN HT base rate) "
        f"against February's healthy median duty of `{study['calibration']['feb_median_duty']*100:.2f}%`:",
        "",
        "| Failure | Duty during failure | Excess duty (pp) | Extra h/day (16 h shift) | Loaded-power basis (Rs/yr) | Above-unload basis (Rs/yr) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for f in study["models"]["power_only"]["failures"]:
        tr = f["foundry_translation"]
        if tr is None:
            lines.append(f"| {f['id']} | — | — | — | — | — |")
        else:
            lines.append(
                f"| {f['id']} | {f['mean_duty_during_pct']:.1f}% | {tr['excess_duty_pp']:.1f} | "
                f"{tr['extra_duty_hours_per_day']:.2f} | {_fmt_rs_in(tr['extra_rs_per_year_loaded'])} | "
                f"{_fmt_rs_in(tr['extra_rs_per_year_vs_unload'])} |"
            )

    lines += [
        "",
        "### Key findings (honest summary)",
        "",
    ]
    for note in study["summary_notes"]:
        lines.append(f"- {note}")

    lines += [
        "",
        "### Post-hoc diagnostic: why false alarms were high (does NOT alter the locked protocol)",
        "",
        "Healthy test-period hours broken down by month (excluding `[−48 h, +24 h]` around F1–F4), using locked February `p99` for `power_only`:",
        "",
        "| Month | Healthy valid h | Duty median | Duty p95 | Power-only alarm share | Alarm h |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for mh in study["post_hoc"]["monthly_healthy"]:
        lines.append(
            f"| {mh['month']} | {mh['healthy_valid_hours']} | {mh['duty_median_pct']:.1f}% | "
            f"{mh['duty_p95_pct']:.1f}% | {mh['power_only_alarm_share']*100:.1f}% | {mh['power_only_alarm_hours']} |"
        )

    lines += [
        "",
        "Post-hoc threshold sensitivity (why continuous-duty saturation hurt the averaged `power_only` composite):",
        "",
        "| Detector & threshold | Caught | F1 | F2 | F3 | F4 | Healthy alarm h | Healthy h / obs wk |",
        "|---|---:|---|---|---|---|---:|---:|",
    ]
    for row in study["post_hoc"]["threshold_sweep"]:
        flags = ["hit" if x else "miss" for x in row["detected_flags"]]
        lines.append(
            f"| {row['label']} | {row['detected_count']}/4 | {flags[0]} | {flags[1]} | {flags[2]} | {flags[3]} | "
            f"{row['healthy_alarm_hours']} | {row['fa_hours_per_obs_week']:.1f} |"
        )

    lines += [
        "",
        "Two real-world effects drive the false-alarm burden: (1) normal baseline duty nearly doubled after February (from 6.0% to 10–12% in March and June–August), placing the static February `p99` (11.5%) right on top of normal summer operation; and (2) unlabelled sustained high-duty runs occurred outside the four published failure buffers in March, May and June (`duty_p95` = 98.5–100.0%). In addition, during continuous 98.6–100% duty (F1 and F3), load cycles never finish within the hour and `starts_per_h` drops to 0, dragging the averaged `power_only` score down to ~5.0; plain `fixed_duty` does not suffer from that saturation effect.",
    ]
    return "\n".join(lines)


def _buffer_mask(hours: pd.DatetimeIndex, failures: tuple[FailureWindow, ...], pre_h: float = 48.0, post_h: float = 24.0) -> np.ndarray:
    mask = np.zeros(len(hours), dtype=bool)
    for f in failures:
        mask |= (hours >= f.start - pd.Timedelta(hours=pre_h)) & (hours <= f.end + pd.Timedelta(hours=post_h))
    return mask


def _compute_dev_plateau_and_supervisor(hourly_all: pd.DataFrame, feb_med: float) -> tuple[list[dict], dict]:
    te = hourly_all[hourly_all.index >= TRAIN_END]
    hours_te = te.index
    valid_te = te["valid"].to_numpy(dtype=bool)
    duty_te = te["duty"].to_numpy(dtype=float)
    in_buf = _buffer_mask(hours_te, FAILURES)

    plateau = []
    for W in (14, 21, 28, 35):
        delta_all = rolling_duty_delta_score(hourly_all.index, hourly_all["valid"].to_numpy(bool), hourly_all["duty"].to_numpy(float), window_days=W, min_valid_hours=168)
        delta_te = delta_all[hourly_all.index >= TRAIN_END]
        for D in (10, 15, 20, 25, 30, 35, 40):
            for P in (2, 3, 4):
                ev = evaluate_detector(hours_te, valid_te, duty_te, delta_te, float(D), FAILURES, feb_med, persistence=P)
                al = apply_persistence(hours_te, valid_te, delta_te, float(D), persistence=P)
                sup = summarize_supervisor_alarms(hours_te, valid_te, duty_te, al, in_buf)
                plateau.append(
                    {
                        "window_days": W,
                        "delta_pp": D,
                        "persistence_h": P,
                        "detected": ev["detected_count"],
                        "fa_episodes": ev["false_alarm_episodes"],
                        "fa_per_obs_week": ev["fa_episodes_per_obs_week"],
                        "ep_98pct": sup["episodes_with_98pct_hour"],
                        "share_ep_98pct": sup["share_episodes_with_98pct_hour"],
                        "leads": [f["lead_hours"] for f in ev["failures"]],
                    }
                )

    # Detailed supervisor summary for the locked rule (28 d, +20 pp, 3 h) on MetroPT-3 dev.
    d28 = rolling_duty_delta_score(hourly_all.index, hourly_all["valid"].to_numpy(bool), hourly_all["duty"].to_numpy(float), window_days=28, min_valid_hours=168)
    d28_te = d28[hourly_all.index >= TRAIN_END]
    al_locked = apply_persistence(hours_te, valid_te, d28_te, DEFAULT_ROLLING_RULE.delta_pp, persistence=DEFAULT_ROLLING_RULE.persistence_hours)
    al_10 = apply_persistence(hours_te, valid_te, d28_te, 10.0, persistence=2)
    sup_locked = summarize_supervisor_alarms(hours_te, valid_te, duty_te, al_locked, in_buf)
    sup_10 = summarize_supervisor_alarms(hours_te, valid_te, duty_te, al_10, in_buf)
    ev_locked = evaluate_detector(hours_te, valid_te, duty_te, d28_te, DEFAULT_ROLLING_RULE.delta_pp, FAILURES, feb_med, persistence=DEFAULT_ROLLING_RULE.persistence_hours)
    return plateau, {"locked_28d_20pp_3h": sup_locked, "locked_eval": ev_locked, "rolling_28d_10pp_2h": sup_10, "delta28_te": d28_te}


def _verify_locked_rule() -> str:
    # Normalize CRLF only? No: hash exact file bytes to match the recorded lock SHA-256.
    with LOCKED_RULE_PATH.open("rb") as fh:
        sha = hashlib.file_digest(fh, "sha256").hexdigest()
    if sha != LOCKED_RULE_SHA256:
        raise ValueError(f"air_health.py SHA-256 changed since lock! expected {LOCKED_RULE_SHA256}, got {sha}")
    return sha


def _run_holdout(csv_path: Path) -> tuple[dict, dict]:
    rule_sha = _verify_locked_rule()
    with csv_path.open("rb") as fh:
        md5 = hashlib.file_digest(fh, "md5").hexdigest()
    with csv_path.open("rb") as fh:
        sha256 = hashlib.file_digest(fh, "sha256").hexdigest()
    if md5 != EXPECTED_HOLDOUT_MD5:
        raise ValueError(f"MetroPT 2022 MD5 mismatch: expected {EXPECTED_HOLDOUT_MD5}, got {md5}")

    header = list(pd.read_csv(csv_path, nrows=0).columns)
    ts_col = next((c for c in header if c.lower().strip() == "timestamp"), None)
    cur_col = next((c for c in header if c.lower().strip() == "motor_current"), None)
    if ts_col is None or cur_col is None:
        return (
            {
                "applicable": False,
                "reason": f"Required columns missing from holdout header: {header}",
                "md5": md5,
                "sha256": sha256,
                "rule_sha256": rule_sha,
            },
            {},
        )

    chunks = []
    for i, ch in enumerate(pd.read_csv(csv_path, usecols=[ts_col, cur_col], chunksize=1_500_000)):
        chunks.append(ch)
        print(f"Loaded holdout chunk {i+1}: {len(ch):,} rows", flush=True)
    raw = pd.concat(chunks, ignore_index=True)
    raw[ts_col] = pd.to_datetime(raw[ts_col])
    raw = raw.sort_values(ts_col, kind="mergesort").reset_index(drop=True)
    ts = raw[ts_col]
    sig = pd.to_numeric(raw[cur_col], errors="coerce").to_numpy(dtype=float)

    cal_mask = ts < HOLDOUT_CAL_END
    cal_sig = sig[cal_mask & np.isfinite(sig)]
    cal_lo = float(np.quantile(cal_sig, 0.01)) if cal_sig.size else float("nan")
    cal_hi = float(np.quantile(cal_sig, 0.99)) if cal_sig.size else float("nan")
    thresholds = fit_state_thresholds(cal_sig)

    res = detect_rolling_duty_leaks(
        ts,
        sig,
        rule=DEFAULT_ROLLING_RULE,
        thresholds=thresholds,
        calibration_end=HOLDOUT_CAL_END,
    )
    hourly = res["hourly"]
    cal_h = hourly[hourly.index < HOLDOUT_CAL_END]
    eval_h = hourly[hourly.index >= HOLDOUT_CAL_END]
    cal_valid = int(cal_h["valid"].sum()) if len(cal_h) else 0

    applicable = (
        not thresholds.degenerate
        and cal_valid >= DEFAULT_ROLLING_RULE.min_valid_hours
        and np.isfinite(cal_lo)
        and np.isfinite(cal_hi)
        and -0.5 <= cal_lo
        and cal_hi <= 30.0
    )

    dt_all = ts.diff().dt.total_seconds().dropna()
    nominal_step_s = float(dt_all[(dt_all > 0) & (dt_all <= 60)].median()) if len(dt_all) else float("nan")
    cal_median_duty = float(cal_h.loc[cal_h["valid"], "duty"].median()) if cal_valid else float("nan")
    cal_p99_duty = float(cal_h.loc[cal_h["valid"], "duty"].quantile(0.99)) if cal_valid else float("nan")

    # Fit old Study 1 composite rule strictly on calibration month (Jan 2022) for comparison.
    power_scorer = RobustFeatureScorer(POWER_FEATURE_SPECS).fit(cal_h, quantile=0.99)

    hours_ev = eval_h.index
    valid_ev = eval_h["valid"].to_numpy(dtype=bool)
    duty_ev = eval_h["duty"].to_numpy(dtype=float)
    delta_ev = eval_h["delta_pp"].to_numpy(dtype=float)
    power_ev = power_scorer.score(eval_h)
    in_buf = _buffer_mask(hours_ev, HOLDOUT_FAILURES)

    configs = [
        ("locked_rolling", "Locked rule (28 d, +20 pp, 3 h)", delta_ev, DEFAULT_ROLLING_RULE.delta_pp, DEFAULT_ROLLING_RULE.persistence_hours),
        ("rolling_10pp_2h", "Rolling 28 d +10 pp, 2 h", delta_ev, 10.0, 2),
        ("fixed_duty", "Fixed duty (Jan p99, 2 h)", duty_ev, cal_p99_duty, 2),
        ("power_only_old", "Old Study 1 composite (Jan p99, 2 h)", power_ev, power_scorer.threshold, 2),
        ("always_normal", "Always normal (baseline)", np.zeros(len(eval_h), dtype=float), float("inf"), 2),
    ]

    models = {}
    supervisor = {}
    for key, label, sc, thr_val, pers in configs:
        ev = evaluate_detector(
            hours_ev,
            valid_ev,
            duty_ev,
            sc,
            thr_val,
            HOLDOUT_FAILURES,
            cal_median_duty,
            persistence=pers,
            cfg=DEFAULT,
        )
        in_scope = [f for f in ev["failures"] if f["id"] in HOLDOUT_IN_SCOPE_IDS]
        ev["label"] = label
        ev["air_leak_detected"] = sum(1 for f in in_scope if f["detected"])
        ev["air_leak_total"] = len(in_scope)
        ev["air_leak_detected_during"] = sum(1 for f in in_scope if f["detected_during"])
        al = apply_persistence(hours_ev, valid_ev, sc, thr_val, persistence=pers)
        supervisor[key] = summarize_supervisor_alarms(hours_ev, valid_ev, duty_ev, al, in_buf)
        models[key] = ev

    monthly = []
    for period, g in hourly.groupby(hourly.index.strftime("%Y-%m")):
        gv = g[g["valid"]]
        monthly.append(
            {
                "month": period,
                "hours_total": int(len(g)),
                "hours_valid": int(len(gv)),
                "duty_median_pct": _round_or_none(float(gv["duty"].median() * 100.0), 2) if len(gv) else None,
                "duty_p95_pct": _round_or_none(float(gv["duty"].quantile(0.95) * 100.0), 2) if len(gv) else None,
            }
        )

    holdout_healthy_med = float(np.nanmedian(duty_ev[valid_ev & ~in_buf])) if np.any(valid_ev & ~in_buf) else float("nan")
    holdout_study = {
        "applicable": bool(applicable),
        "lock_timestamp_utc": LOCKED_TIMESTAMP_UTC,
        "rule_sha256": rule_sha,
        "rule": {
            "plain_sentence": "Alert when loaded duty exceeds its trailing 28-day median by more than 20 percentage points for 3 valid hours in a row.",
            "window_days": DEFAULT_ROLLING_RULE.window_days,
            "min_valid_hours": DEFAULT_ROLLING_RULE.min_valid_hours,
            "delta_pp": DEFAULT_ROLLING_RULE.delta_pp,
            "persistence_hours": DEFAULT_ROLLING_RULE.persistence_hours,
        },
        "dataset": {
            "name": "MetroPT (Zenodo 6854240, 2022)",
            "url": "https://zenodo.org/records/6854240",
            "doi": "10.5281/zenodo.6854240",
            "paper_doi": "10.1038/s41597-022-01877-3",
            "license": "CC BY 4.0",
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
            "authors": "Bruno Veloso, João Gama, Rita P. Ribeiro, and Pedro Mota Pereira",
            "file": "dataset_train.csv",
            "bytes": int(csv_path.stat().st_size),
            "md5": md5,
            "sha256": sha256,
            "rows": int(len(raw)),
            "start": ts.min().isoformat(),
            "end": ts.max().isoformat(),
            "nominal_step_s": round(nominal_step_s, 3) if np.isfinite(nominal_step_s) else None,
            "gaps_over_60s": int((dt_all > 60).sum()),
            "gaps_over_3600s": int((dt_all > 3600).sum()),
            "timestamp_col": ts_col,
            "current_col": cur_col,
        },
        "calibration": {
            "period": "2022-01-01 to 2022-02-01",
            "valid_hours": cal_valid,
            "cal_p01_a": round(cal_lo, 4) if np.isfinite(cal_lo) else None,
            "cal_p99_a": round(cal_hi, 4) if np.isfinite(cal_hi) else None,
            "off_threshold_a": round(thresholds.off_threshold, 4),
            "load_threshold_a": round(thresholds.load_threshold, 4),
            "centroids_a": [round(c, 4) for c in thresholds.centroids],
            "degenerate": bool(thresholds.degenerate),
            "cal_median_duty": round(cal_median_duty, 5) if np.isfinite(cal_median_duty) else None,
            "cal_p99_duty": round(cal_p99_duty, 5) if np.isfinite(cal_p99_duty) else None,
            "healthy_eval_median_duty": round(holdout_healthy_med, 5) if np.isfinite(holdout_healthy_med) else None,
            "power_only_threshold": round(power_scorer.threshold, 4) if np.isfinite(power_scorer.threshold) else None,
        },
        "eval_split": {
            "start": hours_ev.min().isoformat(),
            "end": (hours_ev.max() + pd.Timedelta(hours=1)).isoformat(),
            "calendar_hours": int(len(eval_h)),
            "valid_hours": int(valid_ev.sum()),
            "healthy_valid_hours": int((valid_ev & ~in_buf).sum()),
        },
        "models": models,
        "supervisor": supervisor,
        "monthly": monthly,
    }

    def _q(arr: np.ndarray, scale: float) -> list[int | None]:
        return [int(round(float(v) * scale)) if np.isfinite(v) else None for v in arr]

    web_holdout = {
        "applicable": bool(applicable),
        "source": holdout_study["dataset"],
        "lockTimestampUtc": LOCKED_TIMESTAMP_UTC,
        "ruleSha256": rule_sha,
        "rule": holdout_study["rule"],
        "evalStart": hours_ev.min().isoformat(),
        "hours": int(len(hours_ev)),
        "validHours": int(valid_ev.sum()),
        "persistenceHours": DEFAULT_ROLLING_RULE.persistence_hours,
        "preFaultH": 48,
        "postFaultH": 24,
        "calMedianDutyPct": round(cal_median_duty * 100.0, 2) if np.isfinite(cal_median_duty) else None,
        "calP99DutyPct": round(cal_p99_duty * 100.0, 2) if np.isfinite(cal_p99_duty) else None,
        "healthyEvalMedianDutyPct": round(holdout_healthy_med * 100.0, 2) if np.isfinite(holdout_healthy_med) else None,
        "loadThresholdA": round(thresholds.load_threshold, 2),
        "offThresholdA": round(thresholds.off_threshold, 2),
        "failures": [
            {
                "id": f.id,
                "sourceNr": f.source_nr,
                "label": f.label,
                "inScope": f.id in HOLDOUT_IN_SCOPE_IDS,
                "startH": round((f.start - hours_ev.min()).total_seconds() / 3600.0, 2),
                "endH": round((f.end - hours_ev.min()).total_seconds() / 3600.0, 2),
                "start": f.start.isoformat(),
                "end": f.end.isoformat(),
                "note": f.report_note,
                "meanDutyPct": models["locked_rolling"]["failures"][i]["mean_duty_during_pct"],
            }
            for i, f in enumerate(HOLDOUT_FAILURES)
        ],
        "models": {
            k: {
                "label": m["label"],
                "threshold": m["threshold"],
                "persistence": m["persistence_hours"],
                "airLeakDetected": m["air_leak_detected"],
                "airLeakTotal": m["air_leak_total"],
                "airLeakDuring": m["air_leak_detected_during"],
                "faEpisodes": m["false_alarm_episodes"],
                "faHours": m["false_alarm_hours"],
                "faPerObsWeek": m["fa_episodes_per_obs_week"],
                "faPerCalWeek": m["fa_episodes_per_cal_week"],
                "faHoursPerObsWeek": m["fa_hours_per_obs_week"],
                "healthyAlarmShare": m["healthy_alarm_share"],
                "supervisor": supervisor[k],
                "failures": [
                    {
                        "id": f["id"],
                        "detected": f["detected"],
                        "early": f["detected_early"],
                        "during": f["detected_during"],
                        "leadHours": f["lead_hours"],
                    }
                    for f in m["failures"]
                ],
            }
            for k, m in models.items()
        },
        "monthly": monthly,
        "series": {
            "scale": {"duty": 10, "delta": 10},
            "duty": _q(np.where(valid_ev, duty_ev * 100.0, np.nan), 10),
            "delta": _q(np.where(valid_ev, delta_ev, np.nan), 10),
        },
    }
    return holdout_study, web_holdout


def _markdown_holdout(h: dict) -> str:
    if not h.get("applicable"):
        return f"**Holdout rule marked inapplicable:** {h.get('reason', 'failed applicability check')}"
    ds = h["dataset"]
    cal = h["calibration"]
    lines = [
        f"One-shot run completed on `{ds['file']}` ({ds['rows']:,} rows, `{ds['start']}` to `{ds['end']}`, "
        f"median step `{ds['nominal_step_s']} s`, MD5 `{ds['md5']}`, `air_health.py` SHA-256 verified `{h['rule_sha256'][:16]}…`).",
        "",
        f"Calibration (`{cal['period']}`): `{cal['valid_hours']}` valid hours; OFF/UNLOADED/LOADED thresholds "
        f"`{cal['off_threshold_a']:.2f} A` / `{cal['load_threshold_a']:.2f} A` (centroids `{cal['centroids_a']}`); "
        f"median duty `{cal['cal_median_duty']*100:.2f}%`, p99 `{cal['cal_p99_duty']*100:.2f}%` "
        f"(vs healthy evaluation median `{cal['healthy_eval_median_duty']*100:.2f}%`).",
        "",
        "### Holdout model comparison (Feb–Jun 2022, one shot, no retuning)",
        "",
        "| Model | Air leaks caught (H1, H2) | Oil leak (H3, out of scope) | Unexplained alarms | Alarms / obs wk | Alarms / cal mo | Share with >=98% duty | Healthy alarm share |",
        "|---|---:|---|---:|---:|---:|---:|---:|",
    ]
    for k in ("locked_rolling", "rolling_10pp_2h", "fixed_duty", "power_only_old", "always_normal"):
        m = h["models"][k]
        sup = h["supervisor"][k]
        h3 = next(f for f in m["failures"] if f["id"] == "H3")
        h3_txt = f"Detected ({h3['lead_hours']:+.1f} h)" if h3["detected"] else "Missed"
        ep_98 = f"{sup['episodes_with_98pct_hour']}/{sup['episodes']} ({sup['share_episodes_with_98pct_hour']*100:.0f}%)" if sup["episodes"] else "0/0"
        lines.append(
            f"| {m['label']} | {m['air_leak_detected']}/{m['air_leak_total']} | {h3_txt} | "
            f"{m['false_alarm_episodes']} | {m['fa_episodes_per_obs_week']:.2f} | {sup['episodes_per_cal_month']:.2f} | "
            f"{ep_98} | {m['healthy_alarm_share']*100:.2f}% |"
        )
    lines += [
        "",
        "### Per-failure holdout results (Locked rule: 28 d, +20 pp, 3 h)",
        "",
        "| Failure | Scope | Reported window | Mean duty | Result | First alarm | Lead time (h, + = before) | Alarm h in zone |",
        "|---|---|---|---:|---|---|---:|---:|",
    ]
    for f in h["models"]["locked_rolling"]["failures"]:
        scope = "In-scope air leak" if f["id"] in HOLDOUT_IN_SCOPE_IDS else "Out-of-scope oil leak"
        lead = "—" if f["lead_hours"] is None else f"{f['lead_hours']:+.1f}"
        first = "—" if f["first_alarm"] is None else f["first_alarm"][:16].replace("T", " ")
        md = "—" if f["mean_duty_during_pct"] is None else f"{f['mean_duty_during_pct']:.1f}%"
        lines.append(
            f"| {f['id']} ({f['source_nr']}) | {scope} | `{f['start'][:16].replace('T',' ')}` – `{f['end'][:16].replace('T',' ')}` | "
            f"{md} | {'Detected' if f['detected'] else 'Missed'} | {first} | {lead} | {f['alarm_hours_in_warning_zone']} |"
        )
    sup_l = h["supervisor"]["locked_rolling"]
    lines += [
        "",
        "### Supervisor alarm breakdown by month (unexplained alarms outside `[−48 h, +24 h]`)",
        "",
        f"Locked rule total: **{sup_l['episodes']}** separate alarms (**{sup_l['episodes_per_cal_month']:.2f} / calendar month**, "
        f"**{sup_l['episodes_per_obs_month']:.2f} / observed month**); "
        f"**{sup_l['episodes_with_98pct_hour']} of {sup_l['episodes']}** ({sup_l['share_episodes_with_98pct_hour']*100:.0f}%) "
        f"contained at least one hour at ≥98% loaded duty (**{sup_l['alarm_hours_98pct']} of {sup_l['alarm_hours_in_episodes']}** alarm hours ≥98%).",
        "",
        "Monthly unexplained alarm counts (locked rule): "
        + (", ".join(f"`{mo}`: {cnt}" for mo, cnt in sup_l["episodes_by_month"].items()) or "none")
        + ".",
    ]
    return "\n".join(lines)


def _update_holdout_md(holdout: dict) -> None:
    text = OUT_MD.read_text(encoding="utf-8")
    pattern = r"(<!-- AIR_LEAK_HOLDOUT:BEGIN -->)(.*?)(<!-- AIR_LEAK_HOLDOUT:END -->)"
    replacement = f"\\1\n{_markdown_holdout(holdout)}\n\\3"
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.S)
    if count != 1:
        raise ValueError("Missing AIR_LEAK_HOLDOUT markers in docs/AIR_LEAK_STUDY.md")
    OUT_MD.write_text(updated, encoding="utf-8")


def run_study(archive: Path) -> tuple[dict, dict]:
    digest = verify_archive(archive)
    raw = load_metropt(archive)

    train_raw = raw[raw["timestamp"] < TRAIN_END]
    thresholds = fit_state_thresholds(train_raw["Motor_current"].to_numpy())

    # Audit unsupervised 3-means threshold against DV_eletric strictly on Feb (diagnostic only).
    feb_pred_load = train_raw["Motor_current"].to_numpy() >= thresholds.load_threshold
    feb_gt_load = train_raw["DV_eletric"].to_numpy() > 0.5
    tp = int((feb_pred_load & feb_gt_load).sum())
    fp = int((feb_pred_load & ~feb_gt_load).sum())
    fn = int((~feb_pred_load & feb_gt_load).sum())
    feb_load_p = tp / (tp + fp) if (tp + fp) else 0.0
    feb_load_r = tp / (tp + fn) if (tp + fn) else 0.0

    # Extract gap-aware hourly features across the full span (never filling gaps).
    hourly_all = reindex_hourly(
        extract_hourly_features(
            raw["timestamp"],
            raw["Motor_current"],
            thresholds,
            pressure=raw["TP3"],
        )
    )
    train_h = hourly_all[hourly_all.index < TRAIN_END]
    test_h = hourly_all[hourly_all.index >= TRAIN_END]

    train_valid = train_h[train_h["valid"]]
    feb_median_duty = float(train_valid["duty"].median())
    feb_p99_duty = float(train_valid["duty"].quantile(0.99))

    # Fit scorers strictly on February 2020.
    power_scorer = RobustFeatureScorer(POWER_FEATURE_SPECS).fit(train_h, quantile=0.99)
    pressure_scorer = RobustFeatureScorer(POWER_FEATURE_SPECS + PRESSURE_EXTRA_SPECS).fit(train_h, quantile=0.99)
    iso = NumpyIsolationForest(n_trees=100, max_samples=256, seed=42).fit(train_h, quantile=0.99)

    # Score full series so rolling_duty_delta_score can warm up on February.
    valid_all = hourly_all["valid"].to_numpy(dtype=bool)
    duty_all = hourly_all["duty"].to_numpy(dtype=float)
    delta_all = rolling_duty_delta_score(hourly_all.index, valid_all, duty_all, window_days=28, min_valid_hours=168)

    test_mask = hourly_all.index >= TRAIN_END
    hours_te = test_h.index
    valid_te = test_h["valid"].to_numpy(dtype=bool)
    duty_te = test_h["duty"].to_numpy(dtype=float)

    scores = {
        "always_normal": (np.zeros(len(test_h), dtype=float), float("inf")),
        "fixed_duty": (duty_te, feb_p99_duty),
        "power_only": (power_scorer.score(test_h), power_scorer.threshold),
        "power_pressure": (pressure_scorer.score(test_h), pressure_scorer.threshold),
        "isolation_forest": (iso.score(test_h), iso.threshold),
        "rolling_delta_10pp": (delta_all[test_mask], 10.0),
    }

    models = {}
    for name, (sc, thr) in scores.items():
        models[name] = evaluate_detector(
            hours_te,
            valid_te,
            duty_te,
            sc,
            thr,
            FAILURES,
            feb_median_duty,
            persistence=DEFAULT_PERSISTENCE_HOURS,
            cfg=DEFAULT,
        )

    # Per-failure driver breakdown for the power-only model.
    comp_te = power_scorer.components(test_h)
    failure_drivers = []
    for f in FAILURES:
        m = (hours_te >= f.start) & (hours_te <= f.end) & valid_te
        row = {"id": f.id}
        for col, _, _, _ in POWER_FEATURE_SPECS:
            vals = comp_te.loc[m, col].to_numpy(dtype=float)
            row[col] = round(float(np.nanmean(vals)), 3) if np.any(np.isfinite(vals)) else 0.0
        failure_drivers.append(row)

    # Diagnostic raw duty distribution inside vs outside failures (for honest commentary).
    in_buf = np.zeros(len(test_h), dtype=bool)
    for f in FAILURES:
        in_buf |= (hours_te >= f.start - pd.Timedelta(hours=48)) & (hours_te <= f.end + pd.Timedelta(hours=24))
    healthy_duty = duty_te[valid_te & ~in_buf]

    # Monthly summary across Feb–Aug (excluding tiny 4-hour Sep tail from monthly bars or keeping explicit).
    monthly = []
    for period, g in hourly_all.groupby(hourly_all.index.strftime("%Y-%m")):
        gv = g[g["valid"]]
        monthly.append(
            {
                "month": period,
                "hours_total": int(len(g)),
                "hours_valid": int(len(gv)),
                "duty_median_pct": _round_or_none(float(gv["duty"].median() * 100.0), 2) if len(gv) else None,
                "duty_p95_pct": _round_or_none(float(gv["duty"].quantile(0.95) * 100.0), 2) if len(gv) else None,
            }
        )

    # Also build summary notes purely from computed results.
    po = models["power_only"]
    fd = models["fixed_duty"]
    pp = models["power_pressure"]
    im = models["isolation_forest"]
    rd = models["rolling_delta_10pp"]
    missed_ids = [f["id"] for f in po["failures"] if not f["detected"]]
    summary_notes = [
        f"Power-only explainable (clip-on CT equivalent, locked Feb p99): caught {po['detected_count']} of {po['failure_count']} failures "
        f"({po['detected_during_count']} during the reported window), with {po['false_alarm_episodes']} false-alarm episodes "
        f"({po['fa_episodes_per_obs_week']:.2f} per healthy observed week, {po['healthy_alarm_share']*100:.2f}% of healthy hours).",
        f"Fixed duty baseline: caught {fd['detected_count']}/{fd['failure_count']} with {fd['false_alarm_episodes']} false-alarm episodes "
        f"({fd['fa_episodes_per_obs_week']:.2f}/obs week).",
        f"Power + pressure (adding TP3 bar): caught {pp['detected_count']}/{pp['failure_count']} with {pp['false_alarm_episodes']} false-alarm episodes "
        f"({pp['fa_episodes_per_obs_week']:.2f}/obs week).",
        f"Isolation Forest (power-only, numpy, 100 trees): caught {im['detected_count']}/{im['failure_count']} with {im['false_alarm_episodes']} false-alarm episodes "
        f"({im['fa_episodes_per_obs_week']:.2f}/obs week).",
        f"Rolling 28-day duty delta >= +10 pp (detectives.py machine_health analogy): caught {rd['detected_count']}/{rd['failure_count']} "
        f"with {rd['false_alarm_episodes']} false-alarm episodes ({rd['fa_episodes_per_obs_week']:.2f}/obs week).",
        f"Healthy test-period hourly duty median {float(np.nanmedian(healthy_duty))*100:.2f}% (p95 {float(np.nanquantile(healthy_duty, 0.95))*100:.2f}%) "
        f"vs February training median {feb_median_duty*100:.2f}% (p95 {float(train_valid['duty'].quantile(0.95))*100:.2f}%).",
    ]
    if missed_ids:
        summary_notes.append(f"Missed by power-only model at locked threshold: {', '.join(missed_ids)}.")

    # Post-hoc read-only diagnostics (never alter locked thresholds or results).
    from urjalens.air_health import apply_persistence  # noqa: PLC0415

    po_sc_diag = scores["power_only"][0]
    po_alarm_diag = apply_persistence(hours_te, valid_te, po_sc_diag, power_scorer.threshold, persistence=DEFAULT_PERSISTENCE_HOURS)
    healthy_valid_mask = valid_te & ~in_buf
    monthly_healthy = []
    for period in sorted(set(hours_te.strftime("%Y-%m"))):
        mm = (hours_te.strftime("%Y-%m") == period) & healthy_valid_mask
        if not np.any(mm):
            continue
        monthly_healthy.append(
            {
                "month": period,
                "healthy_valid_hours": int(mm.sum()),
                "duty_median_pct": round(float(np.nanmedian(duty_te[mm]) * 100.0), 2),
                "duty_p95_pct": round(float(np.nanquantile(duty_te[mm], 0.95) * 100.0), 2),
                "power_only_alarm_share": round(float(po_alarm_diag[mm].mean()), 4),
                "power_only_alarm_hours": int(po_alarm_diag[mm].sum()),
            }
        )

    obs_weeks_diag = float(healthy_valid_mask.sum()) / 168.0
    threshold_sweep = []
    for label, sc_arr, thr_val in [
        (f"power_only > {power_scorer.threshold:.2f} (locked)", po_sc_diag, power_scorer.threshold),
        ("power_only > 4.50", po_sc_diag, 4.50),
        ("power_only > 5.00", po_sc_diag, 5.00),
        ("power_only > 6.50", po_sc_diag, 6.50),
        (f"fixed_duty > {feb_p99_duty*100:.1f}% (locked)", duty_te * 100.0, feb_p99_duty * 100.0),
        ("fixed_duty > 20.0%", duty_te * 100.0, 20.0),
        ("fixed_duty > 30.0%", duty_te * 100.0, 30.0),
        ("fixed_duty > 50.0%", duty_te * 100.0, 50.0),
        ("fixed_duty > 70.0%", duty_te * 100.0, 70.0),
    ]:
        al = apply_persistence(hours_te, valid_te, sc_arr, thr_val, persistence=DEFAULT_PERSISTENCE_HOURS)
        flags = [bool(al[(hours_te >= f.start - pd.Timedelta(hours=48)) & (hours_te <= f.end)].any()) for f in FAILURES]
        fa_h = int(al[healthy_valid_mask].sum())
        threshold_sweep.append(
            {
                "label": label,
                "detected_count": int(sum(flags)),
                "detected_flags": flags,
                "healthy_alarm_hours": fa_h,
                "fa_hours_per_obs_week": round(fa_h / obs_weeks_diag, 2) if obs_weeks_diag > 0 else 0.0,
            }
        )

    # Build raw-data gap summary.
    plateau, dev_sup = _compute_dev_plateau_and_supervisor(hourly_all, feb_median_duty)
    dt_all = raw["timestamp"].diff().dt.total_seconds().dropna()
    study = {
        "dataset": {
            "name": "MetroPT-3 Dataset (UCI Machine Learning Repository, id 791)",
            "url": "https://archive.ics.uci.edu/dataset/791/metropt+3+dataset",
            "doi": "10.24432/C5VW3R",
            "license": "CC BY 4.0",
            "license_url": "https://creativecommons.org/licenses/by/4.0/legalcode",
            "creators": "Narjes Davari, Bruno Veloso, Rita P. Ribeiro, and João Gama",
            "archive": digest,
            "rows": int(len(raw)),
            "start": raw["timestamp"].min().isoformat(),
            "end": raw["timestamp"].max().isoformat(),
            "nominal_step_s": 10.0,
            "gaps_over_60s": int((dt_all > 60).sum()),
            "gaps_over_600s": int((dt_all > 600).sum()),
            "gaps_over_3600s": int((dt_all > 3600).sum()),
        },
        "split": {
            "train_start": hourly_all.index.min().isoformat(),
            "train_end": TRAIN_END.isoformat(),
            "train_rows": int(len(train_raw)),
            "train_valid_hours": int(len(train_valid)),
            "test_start": hours_te.min().isoformat(),
            "test_end": (hours_te.max() + pd.Timedelta(hours=1)).isoformat(),
            "test_rows": int(len(raw) - len(train_raw)),
            "test_valid_hours": int(valid_te.sum()),
            "test_calendar_hours": int(len(test_h)),
            "persistence_hours": DEFAULT_PERSISTENCE_HOURS,
            "pre_fault_warning_h": 48,
            "post_fault_buffer_h": 24,
        },
        "calibration": {
            "off_threshold_a": round(thresholds.off_threshold, 4),
            "load_threshold_a": round(thresholds.load_threshold, 4),
            "centroids_a": [round(c, 4) for c in thresholds.centroids],
            "feb_load_vs_dv_eletric_precision": round(feb_load_p, 4),
            "feb_load_vs_dv_eletric_recall": round(feb_load_r, 4),
            "feb_median_duty": round(feb_median_duty, 5),
            "feb_p99_duty": round(feb_p99_duty, 5),
            "power_only_medians": {k: round(v, 4) for k, v in power_scorer.medians.items()},
            "power_only_scales": {k: round(v, 4) for k, v in power_scorer.scales.items()},
            "power_only_threshold": round(power_scorer.threshold, 4),
            "power_pressure_threshold": round(pressure_scorer.threshold, 4),
            "isolation_forest_threshold": round(iso.threshold, 4),
        },
        "models": models,
        "failure_drivers": failure_drivers,
        "monthly": monthly,
        "plateau": plateau,
        "dev_supervisor": {
            "locked_28d_20pp_3h": dev_sup["locked_28d_20pp_3h"],
            "locked_eval": dev_sup["locked_eval"],
            "rolling_28d_10pp_2h": dev_sup["rolling_28d_10pp_2h"],
        },
        "post_hoc": {
            "note": "Read-only error analysis computed after the locked evaluation; never used to tune thresholds.",
            "monthly_healthy": monthly_healthy,
            "threshold_sweep": threshold_sweep,
        },
        "summary_notes": summary_notes,
        "foundry_config": {
            "plant": DEFAULT.plant.name,
            "shift_hours_per_day": DEFAULT.plant.shift_end_hour - DEFAULT.plant.shift_start_hour,
            "compressor_prod_air_kw": DEFAULT.loads.compressor_prod_air_kw,
            "compressor_unload_kw": DEFAULT.loads.compressor_unload_kw,
            "tariff_rs_per_kwh": DEFAULT.tariff.energy_rs_per_unit,
            "production_days_per_year": DEFAULT.plant.production_days_per_year,
        },
    }

    # Compact browser JSON (well under 150 KB): parallel arrays over the test period
    # (4,420 hourly points) so the browser computes exact threshold sweeps live!
    def _quant(arr: np.ndarray, scale: float, digits: int = 0) -> list[int | float | None]:
        out = []
        for v in arr:
            if not np.isfinite(v):
                out.append(None)
            elif digits == 0:
                out.append(int(round(float(v) * scale)))
            else:
                out.append(round(float(v) * scale, digits))
        return out

    # Scale: duty stored as percentage to 1 decimal (x100, digits=1) or integer tenths (x1000).
    # Scores stored to 2 decimals; null marks invalid/missing hours (never zero-filled).
    web_models_summary = {}
    for k in ("always_normal", "fixed_duty", "power_only", "power_pressure", "isolation_forest", "rolling_delta_10pp"):
        m = models[k]
        web_models_summary[k] = {
            "threshold": m["threshold"],
            "detected": m["detected_count"],
            "detectedDuring": m["detected_during_count"],
            "total": m["failure_count"],
            "faEpisodes": m["false_alarm_episodes"],
            "faHours": m["false_alarm_hours"],
            "faPerObsWeek": m["fa_episodes_per_obs_week"],
            "faPerCalWeek": m["fa_episodes_per_cal_week"],
            "faHoursPerObsWeek": m["fa_hours_per_obs_week"],
            "healthyAlarmShare": m["healthy_alarm_share"],
            "failures": [
                {
                    "id": f["id"],
                    "detected": f["detected"],
                    "early": f["detected_early"],
                    "during": f["detected_during"],
                    "leadHours": f["lead_hours"],
                }
                for f in m["failures"]
            ],
        }

    # Hourly grid starts at TRAIN_END (2020-03-01T00:00:00). Every step is +1 hour.
    # Use integer-scaled arrays to stay very small (~65–85 KB raw, ~15 KB gzipped!).
    po_sc = scores["power_only"][0]
    pp_sc = scores["power_pressure"][0]
    if_sc = scores["isolation_forest"][0]
    web_data = {
        "source": {
            "name": "MetroPT-3 (UCI id 791)",
            "url": study["dataset"]["url"],
            "doi": study["dataset"]["doi"],
            "license": "CC BY 4.0",
            "licenseUrl": study["dataset"]["license_url"],
            "authors": study["dataset"]["creators"],
            "rows": study["dataset"]["rows"],
            "nominalStepS": 10,
            "sha256": digest["sha256"],
        },
        "protocol": {
            "trainLabel": "Feb 2020 (healthy calibration)",
            "testStart": hours_te.min().isoformat(),
            "hours": int(len(hours_te)),
            "validHours": int(valid_te.sum()),
            "persistenceHours": DEFAULT_PERSISTENCE_HOURS,
            "preFaultH": 48,
            "postFaultH": 24,
            "febMedianDutyPct": round(feb_median_duty * 100.0, 2),
            "febP99DutyPct": round(feb_p99_duty * 100.0, 2),
            "loadThresholdA": round(thresholds.load_threshold, 2),
            "offThresholdA": round(thresholds.off_threshold, 2),
            "lockedThresholds": {
                "dutyPct": round(feb_p99_duty * 100.0, 3),
                "power": round(power_scorer.threshold, 4),
                "pressure": round(pressure_scorer.threshold, 4),
                "iso": round(iso.threshold, 4),
                "deltaPp": 10.0,
            },
            "sliderMax": {
                "power": round(max(float(np.nanquantile(po_sc[valid_te], 0.999)), power_scorer.threshold * 2.5, 4.0), 1),
                "dutyPct": round(max(float(np.nanquantile(duty_te[valid_te] * 100.0, 0.999)), feb_p99_duty * 150.0, 25.0), 1),
                "pressure": round(max(float(np.nanquantile(pp_sc[valid_te], 0.999)), pressure_scorer.threshold * 2.5, 4.0), 1),
                "iso": 0.85,
            },
        },
        "foundry": study["foundry_config"],
        "failures": [
            {
                "id": f.id,
                "sourceNr": f.source_nr,
                "startH": round((f.start - hours_te.min()).total_seconds() / 3600.0, 2),
                "endH": round((f.end - hours_te.min()).total_seconds() / 3600.0, 2),
                "start": f.start.isoformat(),
                "end": f.end.isoformat(),
                "note": f.report_note,
                "meanDutyPct": po["failures"][i]["mean_duty_during_pct"],
            }
            for i, f in enumerate(FAILURES)
        ],
        "models": web_models_summary,
        "devSupervisor": dev_sup["locked_28d_20pp_3h"],
        "devLockedEval": {
            "detected": dev_sup["locked_eval"]["detected_count"],
            "detectedDuring": dev_sup["locked_eval"]["detected_during_count"],
            "total": dev_sup["locked_eval"]["failure_count"],
            "faEpisodes": dev_sup["locked_eval"]["false_alarm_episodes"],
            "faPerObsWeek": dev_sup["locked_eval"]["fa_episodes_per_obs_week"],
            "healthyAlarmShare": dev_sup["locked_eval"]["healthy_alarm_share"],
            "failures": [
                {
                    "id": f["id"],
                    "detected": f["detected"],
                    "early": f["detected_early"],
                    "during": f["detected_during"],
                    "leadHours": f["lead_hours"],
                }
                for f in dev_sup["locked_eval"]["failures"]
            ],
        },
        "monthly": monthly,
        "series": {
            "scale": {"duty": 10, "power": 100, "delta": 10, "iso": 1000},
            "duty": _quant(np.where(valid_te, duty_te * 100.0, np.nan), 10, 0),
            "power": _quant(po_sc, 100, 0),
            "delta": _quant(np.where(valid_te, dev_sup["delta28_te"], np.nan), 10, 0),
            "iso": _quant(if_sc, 1000, 0),
        },
    }
    return study, web_data


def _update_study_md(study: dict) -> None:
    text = OUT_MD.read_text(encoding="utf-8")
    pattern = r"(<!-- AIR_LEAK_RESULTS:BEGIN -->)(.*?)(<!-- AIR_LEAK_RESULTS:END -->)"
    replacement = f"\\1\n{_markdown_results(study)}\n\\3"
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.S)
    if count != 1:
        raise ValueError("Missing AIR_LEAK_RESULTS markers in docs/AIR_LEAK_STUDY.md")
    OUT_MD.write_text(updated, encoding="utf-8")


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 4) or (len(argv) == 4 and argv[2] != "--holdout"):
        print("Usage: python scripts/metropt_study.py path/to/metropt+3+dataset.zip [--holdout path/to/dataset_train.csv]", file=sys.stderr)
        return 2
    archive = Path(argv[1])
    study, web_data = run_study(archive)
    if len(argv) == 4:
        holdout_csv = Path(argv[3])
        holdout_study, web_holdout = _run_holdout(holdout_csv)
        study["holdout"] = holdout_study
        web_data["holdout"] = web_holdout
        _update_holdout_md(holdout_study)
    OUT_JSON.write_text(json.dumps(study, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    web_text = json.dumps(web_data, separators=(",", ":"), allow_nan=False) + "\n"
    OUT_WEB.write_text(web_text, encoding="utf-8")
    _update_study_md(study)
    print(f"Wrote {OUT_JSON} ({OUT_JSON.stat().st_size:,} bytes)")
    print(f"Wrote {OUT_WEB} ({OUT_WEB.stat().st_size:,} bytes)")
    for line in study["summary_notes"]:
        print(" -", line)
    if "holdout" in study:
        h = study["holdout"]
        if h.get("applicable"):
            m = h["models"]["locked_rolling"]
            s = h["supervisor"]["locked_rolling"]
            print(f"HOLDOUT locked rule: air leaks {m['air_leak_detected']}/{m['air_leak_total']}, FA {m['false_alarm_episodes']} ({m['fa_episodes_per_obs_week']:.2f}/obs wk, {s['episodes_per_cal_month']:.2f}/cal mo, {s['episodes_with_98pct_hour']}/{s['episodes']} >=98% duty)")
        else:
            print("HOLDOUT inapplicable:", h.get("reason"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
