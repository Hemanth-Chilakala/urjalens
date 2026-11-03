"""PV integrals, tariff sensitivity, and hand-checkable fuel/water balances."""

from dataclasses import replace

import numpy as np
import pandas as pd
import pytest

from urjalens.config import DEFAULT
from urjalens.renewables import fuel_switch, open_access, pv_profile, solar_sweep, water_savings


@pytest.mark.parametrize("year, freq, hours", [(2025, "h", 1), (2024, "15min", .25)])
def test_annual_yield_and_subset_consistency(year, freq, hours):
    index = pd.date_range(f"{year}-01-01", f"{year+1}-01-01", inclusive="left", freq=freq)
    pv = pv_profile(index, 1)
    assert pv.sum() * hours == pytest.approx(DEFAULT.solar.specific_yield_kwh_per_kwp_yr, rel=.01)
    assert (pv >= 0).all()
    assert pv_profile(index[100:500], 1).to_numpy() == pytest.approx(pv.iloc[100:500].to_numpy())
    assert pv_profile(index, 0).sum() == 0
    daily = pv.resample("D").sum()
    assert daily.iloc[:20].std() > 0  # Seeded clouds give unequal days within a month.


def _load():
    index = pd.date_range("2025-01-01", periods=14*24, freq="h", tz="Asia/Kolkata")
    return pd.Series(np.where((index.hour >= 6) & (index.hour < 22), 250., 30.), index=index)


def test_sweep_conservation_zero_and_roof_recommendation():
    load = _load()
    result = solar_sweep(load, kwp_values=[0, 100, 250, 350, 900])
    assert 0 <= result["recommended_kwp"] <= result["roof_limit_kwp"]
    assert result["rows"][0]["saving_rs_yr"] == result["rows"][0]["npv_rs"] == 0
    annual_load = load.sum() * result["annualisation_factor"]
    for row in result["rows"]:
        assert row["self_kwh"] <= min(annual_load, row["gen_kwh"]) + 1e-8
        assert row["self_kwh"] + row["export_kwh"] == pytest.approx(row["gen_kwh"])
        assert row["kwp"] <= result["roof_limit_kwp"]


def test_npv_increases_with_tariff():
    low = solar_sweep(_load(), kwp_values=[100])
    high = solar_sweep(_load(), DEFAULT.with_tariff(energy_rs_per_kvah=10), kwp_values=[100])
    assert high["rows"][1]["npv_rs"] > low["rows"][1]["npv_rs"]


def test_solar_saving_uses_timestamp_tariff_and_pf():
    cfg = replace(DEFAULT, solar=replace(DEFAULT.solar, om_rs_per_kwp_yr=0))
    load = _load() * 100
    result = solar_sweep(load, cfg, [1], power_factor=.9)
    from urjalens.tariff import rate_rs_per_kvah
    expected = float((pv_profile(load.index, 1, cfg) * rate_rs_per_kvah(load.index, cfg.tariff) / .9).sum()) * result["annualisation_factor"]
    assert result["rows"][1]["saving_rs_yr"] == pytest.approx(expected)


def test_npv_discounting_and_degradation_by_hand():
    cfg = replace(DEFAULT, solar=replace(DEFAULT.solar, life_years=2, degradation_per_yr=.1))
    load = _load() * 100
    result = solar_sweep(load, cfg, [1], power_factor=1)
    from urjalens.tariff import rate_rs_per_kvah
    gross = float((pv_profile(load.index, 1, cfg) * rate_rs_per_kvah(load.index, cfg.tariff)).sum()) * result["annualisation_factor"]
    expected = (-cfg.solar.capex_rs_per_kwp + (gross - cfg.solar.om_rs_per_kwp_yr) / 1.1
                + (.9 * gross - cfg.solar.om_rs_per_kwp_yr) / 1.1**2)
    assert result["rows"][1]["npv_rs"] == pytest.approx(expected)


@pytest.mark.parametrize("demand, eligible", [(99, False), (100, True), (1900, True)])
def test_open_access_threshold_and_savings(demand, eligible):
    result = open_access(1e6, demand, avg_grid_rs_per_kwh=8)
    assert result["eligible"] is eligible
    assert result["annual_saving_rs"] == pytest.approx(1.6e6 if eligible else 0)
    assert result["annual_delta_rs"] == -result["annual_saving_rs"]


def test_cupola_induction_break_even_and_green_case():
    result = fuel_switch(1000, induction_kwh_per_t=615, solar_share=.5)
    m = result["cupola_vs_induction"]
    assert m["cupola_t_co2_per_t"] == pytest.approx(.12 * 3.1 + 35 * .72 / 1000)
    assert m["induction_grid_t_co2_per_t"] == pytest.approx(615 * .72 / 1000)
    assert m["break_even_grid_ef"] == pytest.approx(.12 * 3.1 * 1000 / (615 - 35))
    assert "not lower-carbon" in m["verdict"]
    assert m["induction_solar_mix_t_co2_per_t"] == pytest.approx(m["induction_grid_t_co2_per_t"] / 2)
    cfg = replace(DEFAULT, carbon=replace(DEFAULT.carbon, grid_ef_t_per_mwh=m["break_even_grid_ef"]))
    at_break = fuel_switch(1, cfg, 615)["cupola_vs_induction"]
    assert at_break["induction_grid_t_co2_per_t"] == pytest.approx(at_break["cupola_t_co2_per_t"])
    assert result["ladle_preheat"]["grid"]["t_co2_saved_yr"] < 0
    assert result["ladle_preheat"]["green_open_access"]["t_co2_saved_yr"] > 0


def test_water_idle_only_and_zero():
    r = water_savings(6, production_days=300)
    assert r["water_m3_yr"] == pytest.approx(6 * 300 * 60 * 2 / 1000)
    assert r["cooling_kwh_saved_yr"] == 6 * 300 * 30
    assert r["evaporation_saved_m3_yr"] == 0
    assert water_savings(0)["water_m3_yr"] == water_savings(0)["cooling_kwh_saved_yr"] == 0
    with pytest.raises(ValueError):
        water_savings(-1)


def test_solar_preheat_cost_uses_configured_levelised_pv_cost():
    cfg = replace(DEFAULT, solar=replace(DEFAULT.solar, life_years=1, discount_rate=0,
                                        capex_rs_per_kwp=0, om_rs_per_kwp_yr=150))
    r = fuel_switch(1000, cfg, solar_share=1)["ladle_preheat"]["solar_mix"]
    assert r["solar_lcoe_rs_per_kwh"] == pytest.approx(.1)  # 150 Rs / 1500 kWh.
    assert r["cost_rs_yr"] == pytest.approx(12600)
    assert r["saving_rs_yr"] == pytest.approx(1425000 - 12600)


def test_invalid_load_and_solar_share():
    with pytest.raises(ValueError):
        solar_sweep(_load().iloc[:24])
    with pytest.raises(ValueError):
        fuel_switch(100, solar_share=1.1)
