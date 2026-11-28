from dataclasses import replace

import numpy as np
import pandas as pd
import pytest
from scipy.stats import t as student_t

from urjalens.mv import FIT_LABEL, coverage_gate, fit_baseline, predict, verify_savings


def synthetic(n=180, seed=42, serial=False):
    rng = np.random.default_rng(seed)
    production = np.arange(n) % 7 != 6
    liquid = np.where(production, rng.uniform(12, 22, n), 0)
    heats = np.where(production, rng.integers(9, 15, n), 0)
    x = np.column_stack([np.ones(n), liquid, production])
    noise = rng.normal(size=n)
    if serial:
        for i in range(1, n):
            noise[i] += 0.85 * noise[i - 1]
    # Orthogonalise against the fitted columns so all true coefficients and SSE
    # are exactly hand-checkable, independently of finite-sample noise bias.
    noise -= x @ np.linalg.lstsq(x, noise, rcond=None)[0]
    noise *= 100 / np.sqrt(np.mean(noise ** 2))
    frame = pd.DataFrame({"date": pd.date_range("2026-01-01", periods=n).date,
                          "phase": "baseline", "production_day": production, "heats": heats,
                          "liquid_t": liquid, "good_t": liquid * 0.65,
                          "kwh": x @ np.array([500, 650, 1000]) + noise})
    return frame, noise


def reporting(model, n=30):
    frame, _ = synthetic(n=n, seed=99)
    frame["phase"] = "reporting"
    frame["kwh"] = predict(model, frame) * 0.9
    return frame


def test_known_coefficients_and_hand_statistics():
    df, noise = synthetic()
    model = fit_baseline(df, try_extra=())
    assert model.intercept == pytest.approx(500, abs=1e-8)
    assert model.coef == pytest.approx({"liquid_t": 650, "production_day": 1000}, abs=1e-8)
    assert model.n == 180 and model.p == 3
    rmse = np.sqrt(np.sum(noise ** 2) / (180 - 3))
    assert model.rmse == pytest.approx(rmse)
    assert model.cv_rmse == pytest.approx(rmse / df.kwh.mean())
    assert model.nmbe == pytest.approx(noise.sum() / (177 * df.kwh.mean()), abs=1e-14)
    sst = np.sum((df.kwh - df.kwh.mean()) ** 2)
    assert model.r2 == pytest.approx(1 - (noise @ noise) / sst)
    assert model.adj_r2 == pytest.approx(1 - (noise @ noise / 177) / (sst / 179))
    assert model.rho == pytest.approx(np.corrcoef(noise[:-1], noise[1:])[0, 1])
    assert model.n_effective == pytest.approx(180 * (1 - model.rho) / (1 + model.rho))
    assert model.t_stat_90 == pytest.approx(student_t.ppf(0.95, model.n_effective - 3))


def test_extra_feature_only_if_adjusted_r2_improves():
    df, _ = synthetic()
    df.kwh += 1200 * df.heats
    base = fit_baseline(df, try_extra=())
    extra = fit_baseline(df)
    assert "heats" in extra.features and extra.adj_r2 > base.adj_r2
    collinear = df.assign(heats=df.liquid_t / 1.5)
    assert "heats" not in fit_baseline(collinear).features
    # An orthogonal optional feature has exactly zero explanatory value.
    x = np.column_stack([np.ones(len(df)), df.liquid_t, df.production_day, df.kwh])
    z = np.random.default_rng(3).normal(size=len(df))
    z -= x @ np.linalg.lstsq(x, z, rcond=None)[0]
    df["uninformative"] = z
    assert "uninformative" not in fit_baseline(df, try_extra=("uninformative",)).features


def test_near_collinear_extra_feature_is_rejected():
    # Heats ~ tonnes / 1.45 with small per-heat noise, as in a real foundry log.
    # Adjusted R² rises slightly, but the pair is unidentifiable (VIF >> 10) and
    # would flip kWh per tonne negative; the plausible two-driver model must win.
    df, _ = synthetic()
    rng = np.random.default_rng(7)
    df["heats"] = np.where(df.production_day, df.liquid_t / 1.45 + rng.normal(0, 0.15, len(df)), 0)
    df["kwh"] += 900 * df.heats - 600 * df.liquid_t
    model = fit_baseline(df)
    assert "heats" not in model.features
    assert model.coef["liquid_t"] > 0


@pytest.mark.parametrize("resolution,cv,nmbe", [("daily", .25, .10), ("hourly", .30, .10), ("monthly", .15, .05)])
def test_acceptance_limits(resolution, cv, nmbe):
    df, _ = synthetic()
    model = fit_baseline(df, resolution=resolution, try_extra=())
    assert model.ashrae["limits"] == {"cv_rmse": cv, "nmbe": nmbe}
    assert model.ashrae["cv_rmse_ok"] and model.ashrae["nmbe_ok"]
    assert "prototype" in model.ashrae["label"] and "Guideline 14" not in model.ashrae["label"]
    if resolution == "daily":
        assert model.ashrae["label"] == FIT_LABEL


def test_known_ten_percent_savings_and_uncertainty_formula():
    df, _ = synthetic()
    model = fit_baseline(df, try_extra=())
    report = reporting(model)
    report.attrs["provenance"] = "measured"
    result = verify_savings(model, report, 8)
    assert result["avoided_pct"] == pytest.approx(0.1)
    assert result["avoided_kwh"] == pytest.approx(predict(model, report).sum() * .1)
    assert result["avoided_rs"] == pytest.approx(result["avoided_kwh"] * 8)
    # ASHRAE autocorrelated form: (n/n')(1 + 2/n').
    formula = (1.26 * model.t_stat_90 * model.cv_rmse * np.sqrt(
        (model.n / model.n_effective) * (1 + 2 / model.n_effective) / len(report)) / .1)
    assert result["fractional_uncertainty_90"] == pytest.approx(formula)
    assert result["absolute_uncertainty_kwh_90"] == pytest.approx(formula * result["avoided_kwh"])
    assert result["meets_50pct_rule"]
    assert result["provenance"] == "measured"
    series = result["series"]
    assert series[-1]["cum_saving"] == pytest.approx(result["avoided_kwh"])
    assert series[-1]["cum_hi"] - series[-1]["cum_saving"] == pytest.approx(result["absolute_uncertainty_kwh_90"])
    widths = [point["cum_hi"] - point["cum_lo"] for point in series]
    assert np.diff(widths).min() > 0
    assert widths[-1] / widths[0] == pytest.approx(np.sqrt(len(report)))


def test_more_reporting_points_shrink_fractional_uncertainty():
    df, _ = synthetic()
    model = fit_baseline(df, try_extra=())
    short = verify_savings(model, reporting(model, 15), 8)
    long = verify_savings(model, reporting(model, 60), 8)
    assert long["fractional_uncertainty_90"] == pytest.approx(short["fractional_uncertainty_90"] / 2)


def test_serial_correlation_widens_uncertainty():
    independent, _ = synthetic(n=600)
    correlated, _ = synthetic(n=600, serial=True)
    iid = fit_baseline(independent, try_extra=())
    serial = fit_baseline(correlated, try_extra=())
    assert iid.cv_rmse == pytest.approx(serial.cv_rmse)
    assert serial.rho > .6
    assert serial.n_effective < iid.n_effective
    a = verify_savings(iid, reporting(iid), 8)
    b = verify_savings(serial, reporting(serial), 8)
    assert b["fractional_uncertainty_90"] > 2 * a["fractional_uncertainty_90"]


def test_masks_predictions_and_index_aligned_rates():
    frame, _ = synthetic()
    mask = frame.index < 90
    model = fit_baseline(frame, mask=mask, try_extra=())
    assert model.n == 90
    report = reporting(model, 20)
    report["provenance"] = "measured"
    rates = pd.Series(np.arange(20) + 1., index=report.index)
    result = verify_savings(model, report.iloc[::-1], rates)
    assert result["avoided_rs"] == pytest.approx(((predict(model, report) - report.kwh) * rates).sum())
    assert result["series"][0]["date"] == report.date.iloc[0].isoformat()
    assert result["provenance"] == "measured"


def test_zero_negative_and_high_uncertainty_savings():
    df, _ = synthetic()
    model = fit_baseline(df, try_extra=())
    report = reporting(model)
    report.kwh = predict(model, report)
    zero = verify_savings(model, report, 8)
    assert zero["avoided_kwh"] == 0 and np.isinf(zero["fractional_uncertainty_90"])
    assert not zero["meets_50pct_rule"]
    report.kwh *= 1.1
    assert verify_savings(model, report, 8)["avoided_pct"] == pytest.approx(-.1)
    assert not verify_savings(model, report, 8)["meets_50pct_rule"]
    uncertain = replace(model, cv_rmse=.8)
    assert not verify_savings(uncertain, reporting(model), 8)["meets_50pct_rule"]


def test_clear_validation_errors():
    df, _ = synthetic()
    with pytest.raises(ValueError, match="Too few points"):
        fit_baseline(df.iloc[:3])
    with pytest.raises(ValueError, match="Constant or collinear"):
        fit_baseline(df.assign(production_day=True))
    with pytest.raises(ValueError, match="Constant target"):
        fit_baseline(df.assign(kwh=1))
    with pytest.raises(ValueError, match="resolution"):
        fit_baseline(df, resolution="weekly")
    with pytest.raises(ValueError, match="finite"):
        fit_baseline(df.assign(kwh=np.nan))
    model = fit_baseline(df, try_extra=())
    with pytest.raises(ValueError, match="at least one"):
        verify_savings(model, df.iloc[:0], 8)
    with pytest.raises(ValueError, match="aligned"):
        verify_savings(model, reporting(model), pd.Series([8.]))


def test_coverage_gate_lists_exclusions():
    df, _ = synthetic(n=20)
    df["coverage"] = 1.0
    df.loc[3, "coverage"] = 0.94
    df.loc[5, "coverage"] = 0.95
    df.loc[8, "liquid_t"] = np.nan                    # production day without matched tonnage
    mask, excluded = coverage_gate(df)
    assert not mask[3] and mask[5] and not mask[8] and mask.sum() == 18
    assert [e["date"] for e in excluded] == [str(df.date[3]), str(df.date[8])]
    assert "94.0%" in excluded[0]["reason"] and "tonnage" in excluded[1]["reason"]
    empty_mask, none = coverage_gate(df.iloc[:0])
    assert len(empty_mask) == 0 and none == []
