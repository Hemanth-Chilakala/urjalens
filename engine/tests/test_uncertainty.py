from dataclasses import asdict, replace

import numpy as np
import pytest

from urjalens.annual import _heat_hours, _summary, baseline_heat_hours, evaluate, round1_results, tn_results
from urjalens.config import DEFAULT
from urjalens.uncertainty import PARAM_LABELS, _evaluator, monte_carlo, tornado


@pytest.fixture(scope="module")
def distribution():
    return monte_carlo(draws=400, seed=7)


def test_seed_and_probability_summary(distribution):
    assert distribution == monte_carlo(draws=400, seed=7)
    assert distribution != monte_carlo(draws=400, seed=8)
    assert distribution["draws"] == 400
    assert distribution["provenance"] == "modelled"
    assert distribution["label"] == "400 of 400 assumed draws"
    assert distribution["tariff"].startswith("TNERC HT Tariff I")
    assert "policy scenario" in distribution["inputs"]["peak_multiplier"]["note"]
    assert sum(distribution["histogram"]["counts"]) == 400
    assert len(distribution["histogram"]["bin_edges"]) == len(distribution["histogram"]["counts"]) + 1
    assert 0 <= distribution["prob_payback_under_12_months"] <= 1
    for metric in ("bill_saved_rs", "bill_saved_pct", "kwh_saved", "t_co2_saved", "payback_months_all_capex"):
        summary = distribution[metric]
        assert summary["p10"] <= summary["p50"] <= summary["p90"]
        assert np.isfinite(list(summary.values())).all()


def test_p50_is_plausible(distribution):
    # Monte Carlo runs on the TN config, so compare with the TN scenario.
    results = tn_results()
    # Independent triangular assumptions include partial adoption and ToD spread.
    # ±5% of the endpoints allows sampling error without accepting a base-case
    # claim in excess of the fully adopted package or near-zero model savings.
    assert 0.95 * results["conservative"]["bill_saved_rs"] < distribution["bill_saved_rs"]["p50"]
    assert distribution["bill_saved_rs"]["p50"] < 1.05 * results["summary"]["bill_saved_rs"]


def test_distribution_direction_and_modes(distribution):
    furnace = distribution["inputs"]["furnace_sec_after"]
    assert furnace["left"] == 600.8 and furnace["mode"] == 603.5 and furnace["right"] == 608.1
    assert furnace["pessimistic"] == 608.1 and furnace["optimistic"] == 600.8


def test_cached_baseline_matches_full_evaluation_and_adoption():
    cfg = DEFAULT
    before = asdict(cfg)
    values = {param: getattr(cfg.uncertainty, param)[1] for param in PARAM_LABELS}
    values.update(adoption_factor=0.0, peak_multiplier=1.18)
    varied = cfg.with_tariff(peak_multiplier=1.18)
    assert varied.tariff.multiplier_of("peak") == 1.18
    # At zero operational adoption, continuous gains vanish while switch-offs,
    # interlock, PF and scheduling stay adopted.
    after = replace(cfg.urjalens, furnace_sec_kwh_per_t=cfg.baseline.furnace_sec_kwh_per_t,
                    compressor_leak_share=cfg.baseline.compressor_leak_share,
                    cooling_kw=cfg.baseline.cooling_kw, night_lighting_kw=cfg.baseline.night_lighting_kw)
    # Monte Carlo plans come from canonical bucketed inputs (bucket=True).
    expected = _summary(evaluate(cfg.baseline, baseline_heat_hours(cfg), varied),
                        evaluate(after, _heat_hours(varied, after, bucket=True), varied), varied)
    actual = _evaluator(cfg)(values)
    for key in expected:
        if isinstance(expected[key], dict):
            assert actual[key] == expected[key]
        else:
            assert actual[key] == pytest.approx(expected[key], rel=1e-12)
    assert asdict(cfg) == before


def test_tornado_endpoints():
    result = tornado()
    assert len(result) == len(PARAM_LABELS)
    assert [row["swing_rs"] for row in result] == sorted((r["swing_rs"] for r in result), reverse=True)
    modes = {param: getattr(DEFAULT.uncertainty, param)[1] for param in PARAM_LABELS}
    trial = _evaluator(DEFAULT)
    for row in result:
        param = row["param"]
        assert row["saving_low_rs"] == trial({**modes, param: row["low_value"]})["bill_saved_rs"]
        assert row["saving_high_rs"] == trial({**modes, param: row["high_value"]})["bill_saved_rs"]
        assert row["saving_high_rs"] >= row["saving_low_rs"]


def test_degenerate_distributions_and_invalid_draws():
    changes = {param: (getattr(DEFAULT.uncertainty, param)[1],) * 3 for param in PARAM_LABELS}
    cfg = replace(DEFAULT, uncertainty=replace(DEFAULT.uncertainty, **changes))
    result = monte_carlo(cfg, draws=3)
    assert result["bill_saved_rs"]["p10"] == result["bill_saved_rs"]["p90"]
    with pytest.raises(ValueError, match="positive integer"):
        monte_carlo(draws=0)


def test_exact_vs_bucketed_plans_at_the_percentile_endpoints():
    from urjalens.uncertainty import bucket_check
    check = bucket_check(draws=60, seed=7)
    assert [r["percentile"] for r in check["rows"]] == ["p10", "p50", "p90"]
    for row in check["rows"]:
        assert np.isfinite(row["exact_rs"]) and np.isfinite(row["bucketed_rs"])
        # Buckets change only which canonical plan is solved; the effect stays small.
        assert abs(row["difference_rs"]) <= 0.01 * abs(row["exact_rs"])
