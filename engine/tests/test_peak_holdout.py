"""The holdout's answer key and scoring. These are not performance targets for the detector."""
from itertools import product
from pathlib import Path
import sys

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
try:
    import peak_holdout as ph
finally:
    sys.path.pop(0)

FAR = ph.FAR


def brute(shapes, early, late, rate, open_, close, gap, no_melt):
    best = np.inf
    for starts in product(range(open_, close), repeat=len(shapes)):
        ends = [s + len(v) for s, v in zip(starts, shapes)]
        if any(e > close or not lo <= e <= hi for e, lo, hi in zip(ends, early, late)):
            continue
        if any(b < a + gap for a, b in zip(ends, starts[1:])):
            continue
        if any(s < b and e > a for s, e in zip(starts, ends) for a, b in no_melt):
            continue
        best = min(best, sum(float(v @ rate[s:s + len(v)]) / 60 for s, v in zip(starts, shapes)))
    return best


def test_answer_key_equals_trying_every_plan():
    rng = np.random.default_rng(3)
    solved = 0
    for _ in range(40):
        shapes = [rng.uniform(100, 1200, rng.integers(2, 6)) for _ in range(3)]
        rate = rng.choice([7.5, 9.375], 30)
        early = sorted(int(v) for v in rng.integers(0, 14, 3))
        late = [int(e + rng.integers(4, 20)) for e in early]
        args = dict(rate=rate, open_=2, close=26, gap=2, no_melt=((11, 13),))
        want = brute(shapes, early, late, **args)
        got, starts = ph.cheapest(shapes, early, late, **args)
        if np.isinf(want):
            assert np.isinf(got) and starts is None
            continue
        solved += 1
        assert got == pytest.approx(want)
        assert sum(float(v @ rate[s:s + len(v)]) / 60 for s, v in zip(starts, shapes)) == pytest.approx(got)
    assert solved >= 15


def test_one_evening_heat_is_avoidable_only_if_its_moulds_were_ready():
    heat = np.full(60, 1000.0)
    shapes = [heat, heat]
    observed = float(heat @ ph.RATE[600:660] + heat @ ph.RATE[1090:1150]) / 60
    free, _ = ph.cheapest(shapes, [360, 360], [FAR, FAR])
    assert observed - free == pytest.approx(1000 * 7.5 * .25)
    late, _ = ph.cheapest(shapes, [360, 1150], [FAR, FAR])
    assert observed - late == pytest.approx(0)


def test_full_floor_forces_an_early_heat():
    ready = [360] * 5 + [450]
    early, late = ph.tap_windows(ready)
    assert late == [450] + [FAR] * 5
    _, starts = ph.cheapest([np.full(60, 1000.0)] * 6, early, late)
    assert starts[0] <= 390


def test_detector_mould_assumption_forces_first_tap_by_ten_with_four_heats():
    early, late = ph.detector_mould_windows(4)
    assert early == [360] * 4
    assert late == [600, 840, 1080, 1320]


def test_scoring():
    base = {"peak_kwh": 100.0}
    assert ph.truth_class({**base, "avoidable_rs": 500.0}) == "avoidable"
    assert ph.truth_class({**base, "avoidable_rs": 499.0}) == "unavoidable"
    assert ph.truth_class({"peak_kwh": 0.0, "avoidable_rs": 0.0}) == "no_peak"
    assert [ph.outcome(c, r) for c in ("avoidable", "unavoidable", "no_peak") for r in (True, False)] == [
        "hit", "miss", "false_alarm", "correct_silence", "false_alarm", "correct_silence"]


def test_moulds_always_fit_the_observed_day():
    for group in ph.GROUPS:
        for i in range(25):
            rng, side = ph.gen.rng_for("t", group, i), ph.gen.rng_for("m", group, i)
            plan = ph.case_plan(side, group)
            dd = ph.gen.plant_day(rng, ph.gen.WEEKDAY, plan)
            ready = ph.mould_ready(side, group, dd["heats"], plan.get("move_last_k", 0))
            assert ph.observed_problems(dd["heats"], ready) == []
            assert ph.truth(dd, ready)["avoidable_rs"] >= -1e-6


def test_word_for_word_checks_the_named_time_against_the_moulds():
    heats = [{"start_min": 600, "end_min": 660}, {"start_min": 1090, "end_min": 1150}]
    ask = [{"heat_no": 2, "could_run_at": "12:00"}]
    assert ph.word_for_word(ask, heats, [360, 780])
    assert not ph.word_for_word(ask, heats, [360, 781])


def test_a_peak_question_never_reaches_a_total():
    import re
    row = ph.run_case({"id": "avoidable_evening:0", "group": "avoidable_evening", "base": 0, "seed": "t"})
    assert "error" not in row, row
    assert row["reported"] and row["reported_rs"] >= ph.CUTOFF_RS
    assert row["counted_rs"] == 0 and "?" in row["question"] and not re.search(r"\b\d{2}:\d{2}\b", row["question"])
    summary = ph.summarise_questions([row])
    assert summary["asked_when_avoidable"]["k"] == 1 and summary["counted_rs"] == 0
