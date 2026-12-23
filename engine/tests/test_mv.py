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


# ---------------------------------------------------------------- R2-D11

def _daily(n=40):
    df, _ = synthetic(n=n)
    df["coverage"] = 1.0
    df["kwh_furnace"] = np.where(df.production_day, df.liquid_t * 600, 0.0)
    df["heat_kwh"] = df.kwh_furnace
    df["heats_matched"] = df.heats
    df["cost_rs"] = df.kwh * 7.5
    df["phase"] = np.where(np.arange(n) < n // 2, "baseline", "reporting")
    return df


@pytest.mark.parametrize("change, code", [
    (dict(liquid_t=0.0), "no_tonnage"),                 # zero tonnes on a production day
    (dict(liquid_t=np.nan), "no_tonnage"),
    (dict(heats=0, heats_matched=0), "no_heats_detected"),
    (dict(kwh_furnace=np.nan), "no_furnace_energy"),     # missing numerator/denominator: fail, not pass
    (dict(heat_kwh=np.nan), "heat_energy_gap"),
    (dict(heats_matched=np.nan), "heat_log_gap"),
    (dict(kwh=0.0), "nonpositive_kwh"),
    (dict(kwh=np.nan), "nonpositive_kwh"),
])
def test_gate_rejects_nonfinite_and_nonpositive_inputs(change, code):
    df = _daily()
    i = int(np.flatnonzero(df.production_day)[0])
    for column, value in change.items():
        df.loc[i, column] = value
    mask, excluded = coverage_gate(df)
    assert not mask[i] and excluded[0]["code"] == code and excluded[0]["phase"] == "baseline"
    assert excluded[0]["check"] in ("meter", "heat-data")


def test_exclusion_summary_text():
    from urjalens.mv import exclusion_summary
    excluded = ([{"phase": "baseline", "code": "meter_coverage", "check": "meter"}] * 2
                + [{"phase": "adoption", "code": "heat_log_gap", "check": "heat-data"}] * 2
                + [{"phase": "reporting", "code": "heat_log_gap", "check": "heat-data"}] * 3)
    s = exclusion_summary(excluded)
    assert s["text"] == "7 days excluded by meter or heat-data checks (3 in reporting)"
    assert s["by_phase"] == {"baseline": 2, "adoption": 2, "reporting": 3}
    assert s["by_reason"] == {"meter_coverage": 2, "heat_log_gap": 5}


def test_lag1_uses_calendar_adjacent_pairs_and_all_vifs_are_listed():
    df, noise = synthetic(n=120)
    keep = np.ones(len(df), dtype=bool)
    keep[::5] = False                                   # drop every fifth day
    model = fit_baseline(df.loc[keep], try_extra=())
    frame = df.loc[keep].reset_index(drop=True)
    x = np.column_stack([np.ones(len(frame)), frame.liquid_t, frame.production_day])
    residual = frame.kwh.to_numpy() - x @ np.linalg.lstsq(x, frame.kwh.to_numpy(), rcond=None)[0]
    days = pd.to_datetime(frame.date)
    adjacent = np.flatnonzero(np.diff(days.to_numpy()) == np.timedelta64(1, "D"))
    assert model.lag1_pairs == len(adjacent) < len(frame) - 1
    assert model.rho == pytest.approx(np.corrcoef(residual[adjacent], residual[adjacent + 1])[0, 1])
    assert model.rho_method == "calendar-adjacent days"
    assert set(model.vif) == {"liquid_t", "production_day"} and all(v >= 1 for v in model.vif.values())


def test_chronological_holdout_and_gated_path():
    from urjalens.mv import chronological_holdout, gated_savings
    df = _daily(80)
    base = df.loc[df.phase == "baseline"]
    h = chronological_holdout(base, test_days=10)
    assert h["status"] == "ok" and h["train_days"] == 30 and h["test_days"] == 10
    train = fit_baseline(base.iloc[:30], try_extra=())
    err = base.kwh.iloc[30:].to_numpy() - predict(train, base.iloc[30:]).to_numpy()
    assert h["out_of_sample_cv"] == pytest.approx(np.sqrt(np.mean(err ** 2)) / base.kwh.iloc[30:].mean())
    assert h["out_of_sample_bias"] == pytest.approx(err.sum() / base.kwh.iloc[30:].sum())
    df.loc[df.phase == "reporting", "kwh"] *= 0.9
    out = gated_savings(df)
    assert out["status"] == "ok" and out["holdout"]["status"] == "ok"
    v = out["verified"]
    assert out["kwh_range_90"]["low"] == pytest.approx(v["avoided_kwh"] - v["absolute_uncertainty_kwh_90"])
    assert out["kwh_range_90"]["high"] == pytest.approx(v["avoided_kwh"] + v["absolute_uncertainty_kwh_90"])
    assert out["kwh_band_90"]["relative"] == pytest.approx(v["fractional_uncertainty_90"])
    assert not any("rs" in k and "band" in k for k in v)                 # no rupee relative band
    # Explicit insufficient-data status, never an exception.
    assert gated_savings(df.iloc[:3])["status"] == "insufficient_data"
    none = df.loc[df.phase == "baseline"]
    assert gated_savings(none)["reason"].startswith("No complete reporting-period day")
    with pytest.raises(ValueError, match="non-positive kWh"):
        bad = df.loc[df.phase == "reporting"].copy()
        bad.iloc[0, bad.columns.get_loc("kwh")] = 0.0
        verify_savings(fit_baseline(df.loc[df.phase == "baseline"], try_extra=()), bad, 8)


def test_full_weight_and_zero_unresolved_minutes_required():
    from urjalens.mv import HEAT_LOG_MIN
    assert HEAT_LOG_MIN == 1.0
    df = _daily(20)
    i = int(np.flatnonzero(df.production_day)[0])
    # 9 of 10 heats weighed (old 90% threshold) must now fail unless reconciled.
    df.loc[i, "heats"] = 10
    df.loc[i, "heats_matched"] = 9
    mask, excl = coverage_gate(df)
    assert not mask[i]
    entry = next(e for e in excl if e["date"] == str(df.at[i, "date"]))
    assert entry["code"] == "heat_log_gap" and "1 of 10 heats has no accepted weight" == entry["reason"]
    df_rec = df.copy()
    df_rec["total_tapped_reconciled"] = False
    df_rec.loc[i, "total_tapped_reconciled"] = True
    mask_rec, _ = coverage_gate(df_rec)
    assert mask_rec[i]

    # Even 1 unresolved incomer minute (99.9% coverage) fails unless register-reconciled.
    df2 = _daily(20)
    df2["unresolved_incomer_min"] = 0
    df2.loc[i, "unresolved_incomer_min"] = 1
    mask2, excl2 = coverage_gate(df2)
    assert not mask2[i] and excl2[0]["code"] == "meter_coverage"
    df2_rec = df2.copy()
    df2_rec["register_reconciled"] = False
    df2_rec.loc[i, "register_reconciled"] = True
    assert coverage_gate(df2_rec)[0][i]


def test_losing_meter_hour_heat_weight_or_heat_never_raises_day_credit():
    """Property-style test (A04 / A01): losing data never raises a reporting day's credited saving."""
    from datetime import date
    from urjalens import aggregate, config, heats as heat_mod, twin as twin_mod
    from urjalens.mv import gated_savings

    cfg = config.DEFAULT
    end = date(2026, 11, 28)
    ds = twin_mod.generate(cfg, end_date=end)
    base_det = heat_mod.detect_heats(ds.readings.furnace, cfg.plant.furnace_power_kw)
    base_matched = heat_mod.match_heat_log(base_det, ds.heat_log)
    base_daily = aggregate.daily_summary(ds.readings, base_matched, ds.phases, cfg, heat_log=ds.heat_log)
    base_res = gated_savings(base_daily, cutoff=end, holdout=False)
    assert base_res["status"] == "ok"
    credited = {r["date"]: r["saving"] for r in base_res["verified"]["series"]}
    rep_prod_dates = sorted(
        d for d in base_daily.loc[(base_daily.phase == "reporting") & base_daily.production_day & (base_daily.date < end), "date"]
        if str(d) in credited
    )
    # After the GPG 50 THERMAL_LOSS update (22 -> 5.4 kWh/t), slightly shorter
    # melt arrays shift the twin's 2% random missing-log draw: 12 reporting
    # production days pass 100% weight coverage (was 17 at 22 -> 8 kWh/t).
    assert len(rep_prod_dates) == 12

    # 1. Exact A04 reproduction: remove 2026-11-27 07:00-07:59 IST incomer_kw only.
    #    Also verify every single hour (00..23) of 2026-11-27 never credits or raises savings.
    tz = cfg.plant.timezone
    nov27 = date(2026, 11, 27)
    before_nov27 = credited[str(nov27)]
    for hour in range(24):
        r = ds.readings.copy()
        t0 = pd.Timestamp(nov27, tz=tz) + pd.Timedelta(hours=hour)
        r.loc[(r.index >= t0) & (r.index < t0 + pd.Timedelta(hours=1)), "incomer_kw"] = np.nan
        d = aggregate.daily_summary(r, base_matched, ds.phases, cfg, heat_log=ds.heat_log)
        res = gated_savings(d, cutoff=end, holdout=False)
        after_map = {row["date"]: row["saving"] for row in res["verified"].get("series", [])}
        assert str(nov27) not in after_map
        if hour == 7:
            assert res["verified"]["avoided_kwh"] <= base_res["verified"]["avoided_kwh"]
            assert before_nov27 > 0

    # 2. For every eligible reporting production day: remove peak hour (07:00),
    #    remove a heat weight, and remove a detected heat.
    starts_local = pd.DatetimeIndex(base_matched.start).tz_convert(tz)
    for day in rep_prod_dates:
        # (a) Remove an hour of meter data (incomer_kw).
        r = ds.readings.copy()
        t0 = pd.Timestamp(day, tz=tz) + pd.Timedelta(hours=7)
        r.loc[(r.index >= t0) & (r.index < t0 + pd.Timedelta(hours=1)), "incomer_kw"] = np.nan
        d_meter = aggregate.daily_summary(r, base_matched, ds.phases, cfg, heat_log=ds.heat_log)
        res_meter = gated_savings(d_meter, cutoff=end, holdout=False)
        after_meter = {row["date"]: row["saving"] for row in res_meter["verified"].get("series", [])}
        assert str(day) not in after_meter

        # (b) Remove one heat weight on this day.
        day_ix = base_matched.index[starts_local.date == day]
        m_wt = base_matched.copy()
        m_wt.loc[day_ix[0], "tonnes"] = np.nan
        d_wt = aggregate.daily_summary(ds.readings, m_wt, ds.phases, cfg, heat_log=ds.heat_log)
        res_wt = gated_savings(d_wt, cutoff=end, holdout=False)
        after_wt = {row["date"]: row["saving"] for row in res_wt["verified"].get("series", [])}
        assert str(day) not in after_wt

        # (c) Remove one detected heat from heats on this day (furnace channel intact).
        m_drop = base_matched.drop(index=day_ix[0])
        d_drop = aggregate.daily_summary(ds.readings, m_drop, ds.phases, cfg, heat_log=ds.heat_log)
        res_drop = gated_savings(d_drop, cutoff=end, holdout=False)
        after_drop = {row["date"]: row["saving"] for row in res_drop["verified"].get("series", [])}
        assert str(day) not in after_drop

