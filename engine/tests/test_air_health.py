"""Unit tests for clip-on air-compressor leak detection (air_health.py)."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from urjalens.air_health import (
    DEFAULT_ROLLING_RULE,
    FailureWindow,
    NumpyIsolationForest,
    RobustFeatureScorer,
    RollingDutyRule,
    apply_persistence,
    detect_rolling_duty_leaks,
    evaluate_detector,
    extract_hourly_features,
    fit_state_thresholds,
    reindex_hourly,
    rolling_duty_delta_score,
    summarize_supervisor_alarms,
    translate_leak_to_foundry,
)
from urjalens.config import DEFAULT


def _make_cycle_signal(
    start: str,
    hours: int,
    *,
    step_s: int = 10,
    period_s: int = 1800,
    loaded_s: int = 110,
    unload_s: int = 400,
    gap: tuple[str, str] | None = None,
) -> tuple[pd.DatetimeIndex, np.ndarray]:
    ts = pd.date_range(start, periods=hours * 3600 // step_s, freq=f"{step_s}s")
    elapsed = (ts - ts[0]).total_seconds().to_numpy()
    phase = elapsed % period_s
    sig = np.where(
        phase < loaded_s,
        5.8,
        np.where(phase < loaded_s + unload_s, 3.7, 0.04),
    )
    if gap is not None:
        ga, gb = pd.Timestamp(gap[0]), pd.Timestamp(gap[1])
        keep = (ts < ga) | (ts >= gb)
        ts, sig = ts[keep], sig[keep]
    return ts, sig


def test_fit_state_thresholds_separates_trimodal_signal():
    _, sig = _make_cycle_signal("2020-02-01 00:00:00", 12)
    thr = fit_state_thresholds(sig)
    assert not thr.degenerate
    assert 0.5 < thr.off_threshold < 3.0
    assert 4.0 < thr.load_threshold < 5.5
    assert thr.centroids[0] < thr.centroids[1] < thr.centroids[2]


@pytest.mark.parametrize("constant", [0.0, 4.0, 7.0])
def test_constant_signal_does_not_crash_or_divide_by_zero(constant: float):
    ts = pd.date_range("2020-02-01 00:00:00", periods=1000, freq="10s")
    sig = np.full(len(ts), constant)
    thr = fit_state_thresholds(sig)
    assert thr.degenerate
    feats = extract_hourly_features(ts, sig, thr)
    assert len(feats) >= 2
    assert np.isfinite(feats["duty"].to_numpy()).all()
    assert feats["n_complete_cycles"].sum() == 0

    scorer = RobustFeatureScorer().fit(feats)
    scores = scorer.score(feats)
    assert np.all(np.isfinite(scores[feats["valid"].to_numpy()]))

    iso = NumpyIsolationForest(n_trees=10, max_samples=16, seed=1).fit(feats)
    iso_scores = iso.score(feats)
    assert np.all(np.isfinite(iso_scores[feats["valid"].to_numpy()]))
    assert np.all((iso_scores[feats["valid"].to_numpy()] >= 0) & (iso_scores[feats["valid"].to_numpy()] <= 1))


def test_empty_and_short_inputs_handled_cleanly():
    thr = fit_state_thresholds([])
    assert thr.degenerate
    empty = extract_hourly_features([], [], thr)
    assert empty.empty
    assert list(empty.columns)[0] == "obs_s"
    assert len(RobustFeatureScorer().fit(empty).score(empty)) == 0

    ts_one = pd.date_range("2020-02-01 00:00:00", periods=1, freq="10s")
    one = extract_hourly_features(ts_one, [5.8], thr)
    assert len(one) == 1
    assert not bool(one["valid"].iloc[0])
    assert np.isnan(RobustFeatureScorer().fit(one).score(one)[0])

    ts_short = pd.date_range("2020-02-01 00:00:00", periods=30, freq="10s")
    short = extract_hourly_features(ts_short, np.full(30, 3.7), thr)
    assert not bool(short["valid"].iloc[0])


def test_duplicate_timestamps_raise_and_unsorted_are_sorted():
    thr = fit_state_thresholds([0.0, 3.7, 5.8])
    dup = [pd.Timestamp("2020-02-01 00:00:00"), pd.Timestamp("2020-02-01 00:00:00")]
    with pytest.raises(ValueError, match="duplicate"):
        extract_hourly_features(dup, [0.0, 5.8], thr)

    ts = pd.to_datetime(["2020-02-01 00:00:10", "2020-02-01 00:00:00", "2020-02-01 00:00:20"])
    out = extract_hourly_features(ts, [5.8, 0.04, 5.8], thr)
    assert out["starts"].sum() == 1


def test_gaps_break_segments_and_suppress_false_starts_and_chaining():
    # A gap cuts right through a loaded pulse; it must not invent a start across the gap
    # and the incomplete hour must be marked invalid rather than zero-duty.
    ts, sig = _make_cycle_signal(
        "2020-02-01 00:00:00",
        6,
        gap=("2020-02-01 01:00:00", "2020-02-01 02:45:00"),
    )
    thr = fit_state_thresholds(sig)
    feats = reindex_hourly(extract_hourly_features(ts, sig, thr))
    assert not bool(feats.loc["2020-02-01 01:00:00", "valid"])
    assert not bool(feats.loc["2020-02-01 02:00:00", "valid"])
    assert np.isnan(feats.loc["2020-02-01 01:00:00", "duty"])

    # Persistence must not chain across a missing/invalid hour.
    hours = pd.date_range("2020-02-01 00:00:00", periods=5, freq="h")
    valid = np.array([True, False, True, True, True])
    scores = np.array([5.0, np.nan, 5.0, 0.1, 5.0])
    alarms = apply_persistence(hours, valid, scores, threshold=1.0, persistence=2)
    assert alarms.tolist() == [False, False, False, False, False]

    # Two adjacent valid hours above threshold trigger on the second hour.
    scores2 = np.array([5.0, 5.0, 0.1, 5.0, 5.0])
    valid2 = np.array([True, True, True, True, True])
    assert apply_persistence(hours, valid2, scores2, 1.0, persistence=2).tolist() == [
        False,
        True,
        False,
        False,
        True,
    ]


def test_nan_samples_split_segments_without_bridging():
    ts = pd.date_range("2020-02-01 00:00:00", periods=10, freq="10s")
    sig = np.array([0.04, 0.04, 5.8, np.nan, np.nan, 5.8, 0.04, 0.04, 5.8, 0.04])
    thr = fit_state_thresholds([0.04, 3.7, 5.8])
    feats = extract_hourly_features(ts, sig, thr, min_obs_s=50.0)
    # After dropping NaNs at [3,4], [5] starts a new segment because broken_before=True,
    # so [5] is NOT a start (no previous sample in segment), [0..2] has a start at [2]
    # (incomplete cycle at segment end), and [5..9] has one complete interior start/cycle at [8].
    assert feats["starts"].sum() == 2
    assert feats["n_complete_cycles"].sum() == 1


def test_synthetic_leak_scores_higher_than_healthy_for_explainable_and_iso():
    rng = np.random.default_rng(7)
    ts_tr, sig_tr = _make_cycle_signal("2020-02-01 00:00:00", 72, period_s=1800, loaded_s=110)
    ts_te, sig_te = _make_cycle_signal("2020-02-04 00:00:00", 24, period_s=900, loaded_s=300)
    thr = fit_state_thresholds(sig_tr)
    f_tr = extract_hourly_features(ts_tr, sig_tr, thr)
    # Add small realistic cycle variation so Isolation Forest splits non-degenerate healthy hours.
    for col, sd in (("duty", 0.004), ("powered_duty", 0.01), ("starts_per_h", 0.15), ("mean_load_cycle_s", 5.0), ("mean_off_s", 25.0)):
        f_tr[col] = np.maximum(0.01, f_tr[col] + rng.normal(0.0, sd, len(f_tr)))
    f_te = extract_hourly_features(ts_te, sig_te, thr)

    scorer = RobustFeatureScorer().fit(f_tr, quantile=0.99)
    s_tr = scorer.score(f_tr)
    s_te = scorer.score(f_te)
    assert np.nanmedian(s_te) > np.nanmax(s_tr)
    drivers = scorer.explain_row(f_te.iloc[5])
    assert drivers["duty"] > 0
    assert drivers["starts_per_h"] > 0
    assert drivers["mean_load_cycle_s"] > 0

    iso = NumpyIsolationForest(n_trees=60, max_samples=64, seed=42).fit(f_tr, quantile=0.99)
    i_tr = iso.score(f_tr)
    i_te = iso.score(f_te)
    assert np.nanmedian(i_te) > np.nanmedian(i_tr)
    assert np.all((i_te >= 0.0) & (i_te <= 1.0))


def test_evaluate_detector_lead_time_buffers_episodes_and_no_accuracy():
    hours = pd.date_range("2020-03-01 00:00:00", periods=240, freq="h")
    valid = np.ones(len(hours), dtype=bool)
    duty = np.full(len(hours), 0.06)
    scores = np.zeros(len(hours))

    # F1 starts at hour 100..110; early alarm at hours 90-91 => lead = +10 h (before start, wait persistence triggers at 91 => +9 h).
    scores[90:92] = 5.0
    # F2 starts at hour 180..190; late alarm at hours 182-183 => persistence triggers at 183 => lead = -3 h.
    scores[182:184] = 5.0
    # Healthy false alarm episode at hours 10-12 (2 alarm hours).
    scores[10:13] = 5.0
    # Inside F1 post-failure buffer (hour 115-116) => excluded from false alarms.
    scores[115:117] = 5.0

    failures = [
        FailureWindow("F1", hours[100], hours[110]),
        FailureWindow("F2", hours[180], hours[190]),
    ]
    res = evaluate_detector(hours, valid, duty, scores, 1.0, failures, 0.06)
    assert "accuracy" not in res
    assert res["detected_count"] == 2
    assert res["detected_during_count"] == 1
    assert res["failures"][0]["detected_early"] is True
    assert res["failures"][0]["lead_hours"] == 9.0
    assert res["failures"][1]["detected_early"] is False
    assert res["failures"][1]["lead_hours"] == -3.0
    assert res["false_alarm_episodes"] == 1
    assert res["false_alarm_hours"] == 2


def test_rolling_duty_delta_is_strictly_causal():
    hours = pd.date_range("2020-02-01 00:00:00", periods=300, freq="h")
    valid = np.ones(len(hours), dtype=bool)
    duty = np.full(len(hours), 0.06)
    duty[250] = 0.26
    delta = rolling_duty_delta_score(hours, valid, duty, window_days=28, min_valid_hours=168)
    assert np.isnan(delta[100])
    assert delta[249] == pytest.approx(0.0)
    assert delta[250] == pytest.approx(20.0)


def test_foundry_translation_matches_config_arithmetic():
    out = translate_leak_to_foundry(0.10, DEFAULT)
    # 0.10 * 16 h = 1.6 h/day * 40 kW = 64 kWh/day * Rs 7.50 = Rs 480/day * 300 = Rs 1,44,000/yr
    assert out["extra_duty_hours_per_day"] == pytest.approx(1.6)
    assert out["extra_kwh_per_day_loaded"] == pytest.approx(64.0)
    assert out["extra_rs_per_day_loaded"] == pytest.approx(480.0)
    assert out["extra_rs_per_year_loaded"] == pytest.approx(144_000.0)
    assert out["extra_rs_per_year_vs_unload"] == pytest.approx(144_000.0 * 32.0 / 40.0)
    assert "not Porto" in out["label"]


def test_locked_rolling_rule_defaults_and_saturation_detection():
    assert DEFAULT_ROLLING_RULE.window_days == 28
    assert DEFAULT_ROLLING_RULE.delta_pp == 20.0
    assert DEFAULT_ROLLING_RULE.persistence_hours == 3

    # 8 days healthy (6% duty), then a 2-hour spike (must NOT alarm), then 5 hours at 100% continuous duty (MUST alarm).
    ts, sig = _make_cycle_signal("2020-02-01 00:00:00", 240, period_s=1800, loaded_s=110)
    sig = sig.copy()
    t0 = ts[0]
    spike = (ts >= t0 + pd.Timedelta(hours=195)) & (ts < t0 + pd.Timedelta(hours=197))
    leak = (ts >= t0 + pd.Timedelta(hours=210)) & (ts < t0 + pd.Timedelta(hours=215))
    sig[spike] = 5.8
    sig[leak] = 5.8

    res = detect_rolling_duty_leaks(ts, sig, calibration_end=t0 + pd.Timedelta(days=7))
    assert len(res["episodes"]) == 1
    ep = res["episodes"][0]
    assert ep["has_98pct_hour"] is True
    assert ep["peak_duty_pct"] >= 99.0
    assert "28-day median" in ep["reason"]
    assert "pp" in ep["reason"]

    # Supervisor summary counts the saturated episode accurately.
    h = res["hourly"]
    sup = summarize_supervisor_alarms(
        h.index,
        h["valid"].to_numpy(bool),
        h["duty"].to_numpy(float),
        h["alarm"].to_numpy(bool),
        np.zeros(len(h), dtype=bool),
    )
    assert sup["episodes"] == 1
    assert sup["episodes_with_98pct_hour"] == 1
    assert sup["share_episodes_with_98pct_hour"] == 1.0


def test_detect_rolling_duty_leaks_handles_empty_short_and_gaps():
    empty = detect_rolling_duty_leaks([], [])
    assert empty["episodes"] == []
    assert empty["hourly"].empty

    ts_short = pd.date_range("2020-02-01 00:00:00", periods=10, freq="10s")
    short = detect_rolling_duty_leaks(ts_short, np.full(10, 5.8))
    assert short["episodes"] == []

    # Gap inside elevated run prevents 3-hour persistence from chaining.
    ts, sig = _make_cycle_signal("2020-02-01 00:00:00", 220, period_s=1800, loaded_s=110)
    sig = sig.copy()
    t0 = ts[0]
    sig[(ts >= t0 + pd.Timedelta(hours=200)) & (ts < t0 + pd.Timedelta(hours=202))] = 5.8
    sig[(ts >= t0 + pd.Timedelta(hours=203)) & (ts < t0 + pd.Timedelta(hours=205))] = 5.8
    keep = ~((ts >= t0 + pd.Timedelta(hours=202)) & (ts < t0 + pd.Timedelta(hours=203)))
    res = detect_rolling_duty_leaks(ts[keep], sig[keep], rule=RollingDutyRule(persistence_hours=3))
    assert res["episodes"] == []
