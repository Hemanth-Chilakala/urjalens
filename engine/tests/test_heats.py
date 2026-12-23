"""Detection against hidden truth plus independent blip/re-melt/matching cases."""

import numpy as np
import pandas as pd
import pytest

from urjalens.heats import detect_heats, match_heat_log, score_detection
from urjalens.model import HEAT_COLUMNS, HEAT_LOG_COLUMNS


def test_detection_targets(twin, detected):
    assert tuple(detected.columns) == HEAT_COLUMNS + ("log_flag",)
    score = score_detection(detected, twin.truth_heats)
    assert score["precision"] >= 0.97 and score["recall"] >= 0.97
    assert score["median_abs_kwh_err_pct"] <= 1.5
    assert score["median_abs_hold_err_min"] <= 2
    assert score["median_abs_start_err_min"] <= 1
    valid = detected.log_flag == "ok"
    np.testing.assert_allclose(detected.loc[valid, "sec_kwh_per_t"], detected.loc[valid, "kwh"] / detected.loc[valid, "tonnes"])
    assert detected.loc[~valid, "sec_kwh_per_t"].isna().all()
    assert set(detected.log_flag) == {"ok", "missing_log", "implausible_tonnage"}
    assert len(detected.attrs["data_gaps"]) == 2
    assert score["median_abs_kwh_err_pct"] > .001
    assert detected.heat_id.is_unique
    for _, group in detected.groupby(detected.start.dt.date):
        assert group.heat_id.iloc[0].endswith("-01")


def test_ramp_blips_dropout_and_remelt():
    idx = pd.date_range("2026-11-02 06:00", periods=40, freq="min", tz="Asia/Kolkata")
    values = np.zeros(40)
    values[0:2] = 1000  # Too short to count.
    values[6:9] = [300, 700, 1000]
    values[9:17] = 1150
    values[17:20] = 180
    values[20:25] = 1100  # Re-melt stays inside this heat.
    values[25:30] = 160
    values[12] = 0  # One missing-power minute is not a new heat.
    detected = detect_heats(pd.Series(values, index=idx), 1200)
    assert len(detected) == 1
    heat = detected.iloc[0]
    assert heat.start == idx[6] and heat.end == idx[30]
    assert heat.melt_end == idx[25] and heat.hold_min == 5
    assert heat.kwh == pytest.approx(values[6:30].sum() / 60)
    assert pd.isna(heat.tonnes) and pd.isna(heat.grade)


def test_matching_nearest_one_to_one_and_missing(twin, detected):
    source = detected.iloc[:4].copy()
    end = source.end.tolist()
    logs = pd.DataFrame([
        ("A", end[0].date(), "FG260", 1.42, end[0] + pd.Timedelta(minutes=5)),
        ("duplicate", end[0].date(), "SG500-7", 1.44, end[0] + pd.Timedelta(minutes=6)),
        ("C", end[2].date(), "SG500-7", 1.48, end[2] - pd.Timedelta(minutes=3)),
        ("late", end[3].date(), "FG260", 1.4, end[3] + pd.Timedelta(minutes=21)),
    ], columns=HEAT_LOG_COLUMNS)
    result = match_heat_log(source, logs.iloc[::-1])
    assert result.heat_no.iloc[0] == "A" and result.heat_no.iloc[2] == "C"
    assert pd.isna(result.tonnes.iloc[1]) and pd.isna(result.tonnes.iloc[3])
    assert result.heat_no.dropna().is_unique
    pd.testing.assert_frame_equal(source, detected.iloc[:4])


def test_empty_and_validation(twin):
    empty = twin.readings.furnace.iloc[:0]
    assert tuple(detect_heats(empty, 1200).columns) == HEAT_COLUMNS
    with pytest.raises(ValueError):
        detect_heats(empty, 0)
    with pytest.raises(ValueError):
        detect_heats(pd.Series([0, 10], index=pd.date_range("2026-01-01", periods=2, freq="min")), 1200)


def test_score_penalises_missing_and_extra(twin, detected):
    truth = twin.truth_heats.iloc[:5]
    score = score_detection(detected.iloc[:4], truth)
    assert score["precision"] == 1 and score["recall"] == 0.8
    score = score_detection(detected.iloc[:6], truth)
    assert score["precision"] == pytest.approx(5 / 6) and score["recall"] == 1


def test_charging_off_and_sampling_do_not_split_heat():
    idx = pd.date_range("2026-11-02 06:00", periods=100, freq="min", tz="Asia/Kolkata")
    v = np.zeros(100)
    v[5:60] = 1150
    v[15:21] = 0  # Six-minute scrap charge, before any holding phase.
    v[30:35] = 300
    v[60:72] = 180
    v[64:67] = 0  # Spectrometer sample resumes at holding power.
    v[80:95] = 1150  # Eight-minute tap interval must separate the next heat.
    v[95:98] = 160
    result = detect_heats(pd.Series(v, index=idx), 1200)
    assert len(result) == 2
    assert result.iloc[0].hold_min == 12
    assert result.iloc[0].end == idx[72]
    assert result.iloc[0].kwh == pytest.approx(v[5:72].sum()/60)


def test_short_nan_interpolation_and_long_gap_quality():
    idx = pd.date_range("2026-11-02 06:00", periods=160, freq="min", tz="Asia/Kolkata")
    v = np.zeros(160)
    v[5:55] = 1150
    v[55:65] = 180
    v[20:25] = np.nan
    result = detect_heats(pd.Series(v, index=idx), 1200)
    assert len(result) == 1 and result.iloc[0].kwh == pytest.approx((50*1150+10*180)/60)
    v[30:60] = np.nan
    result = detect_heats(pd.Series(v, index=idx), 1200)
    assert result.empty and len(result.attrs["data_gaps"]) == 1


def test_implausible_operator_tonnes_are_not_sec(twin, detected):
    heat = detected.iloc[:1]
    logs = pd.DataFrame([("bad", heat.end.iloc[0].date(), "FG260", 14.5, heat.end.iloc[0])], columns=HEAT_LOG_COLUMNS)
    result = match_heat_log(heat, logs)
    assert result.log_flag.iloc[0] == "implausible_tonnage"
    assert pd.isna(result.sec_kwh_per_t.iloc[0])
    # Nor may the typo reach carbon allocation, which weights by tonnes.
    assert pd.isna(result.tonnes.iloc[0])


def test_heat_flags_match_the_inbox_rules():
    from urjalens.config import DEFAULT
    from urjalens.heats import heat_flags
    base = {"grade": "FG260", "sec_kwh_per_t": 610.0, "hold_min": 9.0, "log_flag": "ok"}
    assert heat_flags(base, DEFAULT) == []
    # long_hold: holding above 15 min (the bot's hold note uses the same rule).
    assert heat_flags({**base, "hold_min": 36.0}, DEFAULT) == ["long_hold"]
    assert heat_flags({**base, "hold_min": 15.0}, DEFAULT) == []
    # high_sec: above 1.05 x the practice target (FG260 600, SG500-7 625 kWh/t).
    assert heat_flags({**base, "sec_kwh_per_t": 631.0}, DEFAULT) == ["high_sec"]
    assert heat_flags({**base, "grade": "SG500-7", "sec_kwh_per_t": 650.0}, DEFAULT) == []
    assert heat_flags({**base, "grade": "SG500-7", "sec_kwh_per_t": 660.0}, DEFAULT) == ["high_sec"]
    # possible_merged: above 1.6 x the melt benchmark (560 / 585), replaces high_sec.
    assert heat_flags({**base, "sec_kwh_per_t": 1200.0, "hold_min": 20.0}, DEFAULT) == ["possible_merged", "long_hold"]
    # possible_split: below 0.70 x the melt benchmark (a fragment receiving a full heat weight).
    assert heat_flags({**base, "sec_kwh_per_t": 83.1, "hold_min": 5.0}, DEFAULT) == ["possible_split"]
    assert heat_flags({**base, "sec_kwh_per_t": 391.9}, DEFAULT) == ["possible_split"]
    assert heat_flags({**base, "sec_kwh_per_t": 509.8}, DEFAULT) == []
    assert heat_flags({"grade": None, "sec_kwh_per_t": None, "hold_min": 5.0, "log_flag": "missing_log"}, DEFAULT) == ["missing_log"]
    assert DEFAULT.heat_targets.practice_sec_kwh_per_t == {"FG260": 600.0, "SG500-7": 625.0}
    assert DEFAULT.twin.melt_kwh_per_t == {"FG260": 560.0, "SG500-7": 585.0}
