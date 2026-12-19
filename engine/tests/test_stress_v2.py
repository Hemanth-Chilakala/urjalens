"""Regression checks for the independent simulator's scoring, not performance targets."""
from pathlib import Path
import sys

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
try:
    import stress_v2 as bench
finally:
    sys.path.pop(0)


def test_one_detection_cannot_get_credit_for_two_heats():
    pairs, overlap = bench.match_intervals(
        np.array([0, 60]), np.array([60, 120]), np.array([40]), np.array([90])
    )
    assert pairs == [(1, 0)]
    assert overlap.tolist() == [[20], [30]]


def test_touching_intervals_are_not_matched():
    a, b = np.array([0]), np.array([60])
    assert bench.match_intervals(a, b, b, b + 60)[0] == []
    assert bench.match_intervals(a, b, b[:0], b[:0])[0] == []


def test_gap_boundary_at_both_ends():
    mask = np.array([True] * 5 + [False] + [True] * 6)
    assert bench.long_gap_mask(mask).tolist() == [False] * 6 + [True] * 6


def test_no_trials_is_distinct_from_no_false_alarms():
    assert bench.wilson(0, 0) is None
    low, high = bench.wilson(0, 144)
    assert low == pytest.approx(0)
    assert .025 < high < .027


def test_rebuilding_report_preserves_protocol(tmp_path):
    path = tmp_path / "results.md"
    path.write_text("# Protocol\n", encoding="utf-8")
    for result in ("initial score", "latest score"):
        bench.write_markdown(path, result)
    report = path.read_text(encoding="utf-8")
    assert report.startswith("# Protocol")
    assert report.count(bench.MD_BEGIN) == report.count(bench.MD_END) == 1
    assert "latest score" in report and "initial score" not in report
