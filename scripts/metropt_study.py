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
    POWER_FEATURE_SPECS,
    PRESSURE_EXTRA_SPECS,
    FailureWindow,
    NumpyIsolationForest,
    RobustFeatureScorer,
    evaluate_detector,
    extract_hourly_features,
    fit_state_thresholds,
    reindex_hourly,
    rolling_duty_delta_score,
)
from urjalens.config import DEFAULT  # noqa: E402

EXPECTED_SHA256 = "aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a"
EXPECTED_MD5 = "c6fb0621aaa9230f90b2924f6f4ef774"
CSV_MEMBER = "MetroPT3(AirCompressor).csv"
TRAIN_END = pd.Timestamp("2020-03-01 00:00:00")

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


def _update_study_md(study: dict) -> None:
    text = OUT_MD.read_text(encoding="utf-8")
    pattern = r"(<!-- AIR_LEAK_RESULTS:BEGIN -->)(.*?)(<!-- AIR_LEAK_RESULTS:END -->)"
    replacement = f"\\1\n{_markdown_results(study)}\n\\3"
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.S)
    if count != 1:
        raise ValueError("Missing AIR_LEAK_RESULTS markers in docs/AIR_LEAK_STUDY.md")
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
        "monthly": monthly,
        "series": {
            "scale": {"duty": 100, "power": 1000, "pressure": 1000, "iso": 1000},
            "duty": _quant(np.where(valid_te, duty_te * 100.0, np.nan), 100, 0),
            "power": _quant(po_sc, 1000, 0),
            "pressure": _quant(pp_sc, 1000, 0),
            "iso": _quant(if_sc, 1000, 0),
        },
    }
    return study, web_data


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("Usage: python scripts/metropt_study.py path/to/metropt+3+dataset.zip", file=sys.stderr)
        return 2
    archive = Path(argv[1])
    study, web_data = run_study(archive)
    OUT_JSON.write_text(json.dumps(study, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    web_text = json.dumps(web_data, separators=(",", ":"), allow_nan=False) + "\n"
    OUT_WEB.write_text(web_text, encoding="utf-8")
    _update_study_md(study)
    print(f"Wrote {OUT_JSON} ({OUT_JSON.stat().st_size:,} bytes)")
    print(f"Wrote {OUT_WEB} ({OUT_WEB.stat().st_size:,} bytes)")
    for line in study["summary_notes"]:
        print(" -", line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
