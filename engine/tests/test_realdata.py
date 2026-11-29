"""Real CSV reconciliation and synthetic meter-import / PF examples."""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from urjalens.config import DEFAULT
from urjalens.realdata import UCI_PATH, analyse_uci, load_survey, load_uci_steel, uci_daily
from urjalens.tariff import rate_rs_per_kvah


def test_load_reconciles_raw_energy_and_timestamp_edges():
    df = load_uci_steel()
    assert len(df) == 35040
    assert df.index.tz is None and df.index.is_monotonic_increasing and not df.index.has_duplicates
    assert (df.index.to_series().diff().dropna() == pd.Timedelta(minutes=15)).all()
    assert df.index[0] == pd.Timestamp("2018-01-01")
    assert df.index[-1] == pd.Timestamp("2018-12-31 23:45")
    assert df.loc["2018-01-01 23:45", "kwh"] == 3.42
    assert df.kwh.sum() == pytest.approx(pd.read_csv(UCI_PATH).Usage_kWh.sum())
    assert df.kwh.sum() == pytest.approx(959636.71)
    assert (df.kw == df.kwh * 4).all()
    assert df.pf_lag.between(0, 1).all()


def test_analysis_shapes_ranges_and_strict_json():
    a = analyse_uci()
    json.dumps(a, allow_nan=False)
    assert {"dataset", "power_factor", "tod", "demand", "idle_baseload", "load_type_mix", "series"} <= a.keys()
    assert a["provenance"] == "measured"
    assert a["dataset"]["completeness"] == 1
    assert .7 < a["power_factor"]["energy_weighted_pf"] < 1
    assert a["power_factor"]["kvah_penalty_rs_yr"] > 0
    assert 0 < a["tod"]["peak_kwh_share"] < 1
    assert a["tod"]["shift_25pct_saving_rs_yr"] == pytest.approx(2.5 * a["tod"]["shift_10pct_saving_rs_yr"])
    assert 0 < a["demand"]["load_factor"] < 1
    assert 0 <= a["idle_baseload"]["always_on_share"] <= 1
    assert len(a["demand"]["monthly_max_kw"]) == 12
    assert len(a["series"]["daily_profiles"]) == 24
    assert len(a["series"]["monthly_kwh"]) == 12


def test_pf_net_reactive_and_kvah_billing_hand_calculation():
    index = pd.date_range("2025-01-06 18:00", periods=2, freq="15min")
    # Net Q +4 and -4, so each block has 5 kVAh and PF .6.
    df = pd.DataFrame({"kwh": [3., 3.], "kvarh_lag": [5., 0.],
                       "kvarh_lead": [1., 4.], "load_type": ["Light_Load"] * 2}, index=index)
    a = analyse_uci(df)
    pf = a["power_factor"]
    assert pf["kvah"] == 10
    assert pf["energy_weighted_pf"] == pytest.approx(.6)
    assert pf["share_below_0_90"] == 1
    expected = ((5 - 3 / .99) * rate_rs_per_kvah(index, DEFAULT.tariff)).sum() * 8760 / .5
    assert pf["kvah_penalty_rs_yr"] == pytest.approx(expected)
    assert a["demand"]["monthly_max_kva"]["2025-01"] == 20
    assert a["demand"]["demand_charge_rs"] == 20 * DEFAULT.tariff.demand_rs_per_kva_month


def test_daily_hook_conserves_energy_and_minutes():
    df = load_uci_steel()
    daily = uci_daily(df)
    assert len(daily) == 365
    assert daily.kwh.sum() == pytest.approx(df.kwh.sum())
    assert daily.kvarh_lag.sum() == pytest.approx(df.kvarh_lag.sum())
    assert (daily.filter(like="_minutes").sum(axis=1) == 1440).all()
    assert daily.weekday.sum() == 261


def test_survey_mapping_power_and_unfilled_gap():
    mapping = {"timestamp": "Timestamp", "kwh": "Block kWh", "kvah": "Block kVAh", "kvarh": "Block kvarh"}
    path = Path(__file__).parent / "fixtures/survey_30min.csv"
    df = load_survey(path, mapping)
    assert len(df) == 4 and str(df.index.tz) == "Asia/Kolkata"
    assert df.iloc[0].to_dict() == {"incomer_kw": 20., "incomer_kvar": 15., "incomer_kva": 25.}
    assert df.iloc[2].isna().all()
    assert df.iloc[3].incomer_kvar == -22.5
    assert df.attrs["gap_count"] == 1
    assert df.attrs["gaps"] == ["2025-01-01T01:00:00+05:30"]
    assert df.attrs["completeness"] == .75
    inferred = load_survey(path, {k: v for k, v in mapping.items() if k != "kvarh"}, interval_min=30)
    assert inferred.iloc[0].incomer_kvar == 15


def test_survey_missing_reactive_is_not_assumed_zero():
    path = Path(__file__).parent / "fixtures/survey_30min.csv"
    df = load_survey(path, {"timestamp": "Timestamp", "kwh": "Block kWh"}, interval_min=30)
    assert np.isnan(df.incomer_kvar).all()


def test_uci_fit_wording_holdout_and_tiered_pf():
    from urjalens.realdata import uci_mv
    df = load_uci_steel()
    fit = uci_mv(df)
    assert "No production variable was available" in fit["wording"]
    assert fit["cv_rmse_label"].startswith("Training CV(RMSE)")
    h = fit["holdout"]
    assert h["status"] == "ok" and h["train_days"] == 270 and h["test_days"] == 95
    assert h["out_of_sample_cv"] > 0.25                 # the held-out error still exceeds the criterion
    pf = analyse_uci(df)["power_factor"]
    billing = pf["energy_weighted_pf"]
    assert 0.75 <= billing < 0.85
    # Tier 2 of para 3.1.1.6: the whole deficit from 0.90 at 1.5% per 0.01.
    assert pf["pf_penalty_share_at_billing_pf"] == pytest.approx((0.90 - billing) / 0.01 * 0.015)
    assert "1.5%" in pf["pf_penalty_rule_text"]
