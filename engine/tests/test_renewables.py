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
    # TN bills kWh: PF does not change the value of self-use.
    expected = float((pv_profile(load.index, 1, cfg) * rate_rs_per_kvah(load.index, cfg.tariff)).sum()) * result["annualisation_factor"]
    assert result["rows"][1]["saving_rs_yr"] == pytest.approx(expected)
    from urjalens.config import ROUND1_TARIFF
    legacy = solar_sweep(load, replace(cfg, tariff=ROUND1_TARIFF), [1], power_factor=.9)
    expected = float((pv_profile(load.index, 1, cfg) * rate_rs_per_kvah(load.index, ROUND1_TARIFF) / .9).sum()) * legacy["annualisation_factor"]
    assert legacy["rows"][1]["saving_rs_yr"] == pytest.approx(expected)


def test_npv_discounting_and_degradation_by_hand():
    cfg = replace(DEFAULT, solar=replace(DEFAULT.solar, life_years=2, degradation_per_yr=.1))
    load = _load() * 100
    result = solar_sweep(load, cfg, [1], power_factor=1)
    from urjalens.tariff import rate_rs_per_kvah
    gross = float((pv_profile(load.index, 1, cfg) * rate_rs_per_kvah(load.index, cfg.tariff)).sum()) * result["annualisation_factor"]
    expected = (-cfg.solar.capex_rs_per_kwp + (gross - cfg.solar.om_rs_per_kwp_yr) / 1.1
                + (.9 * gross - cfg.solar.om_rs_per_kwp_yr) / 1.1**2)
    assert result["rows"][1]["npv_rs"] == pytest.approx(expected)


@pytest.mark.parametrize("demand, eligible", [(99, False), (100, False), (102, True), (1900, True)])
def test_open_access_threshold_and_savings(demand, eligible):
    # Screened in kW (kVA x PF 0.985) against the 100 kW GEOA threshold.
    result = open_access(1e6, demand, avg_grid_rs_per_kwh=8, coverage_share=.4)
    assert result["eligible"] is eligible
    # R2-D10: no indicative saving; the break-even generator tariff instead
    # (avoided rate - wheeling 1.04 - CSS 1.99, T.O. 6 of 2025 para 2.4.2).
    assert "annual_saving_rs" not in result and "potential_saving_rs" not in result
    assert result["break_even_generator_rs_per_kwh"] == pytest.approx(8 - 1.04 - 1.99)
    assert result["break_even_generator_with_as_rs_per_kwh"] == pytest.approx(8 - 1.04 - 1.99 - .63)
    assert result["covered_kwh_yr"] == pytest.approx(.4e6)
    assert result["landed_rs_per_kwh_note"] == "quote needed"
    charges = {c["name"]: c for c in result["charges"]}
    assert charges["Wheeling / network charges (HT)"]["rs_per_kwh"] == 1.04
    assert charges["Cross-subsidy surcharge (HT IA)"]["rs_per_kwh"] == 1.99
    assert charges["Additional surcharge"]["rs_per_kwh"] == .63 and "GEOA" in charges["Additional surcharge"]["source"]
    assert all({"name", "rs_per_kwh", "source"} == set(c) for c in result["charges"])
    assert "green attributes" in result["green_attributes_note"]
    assert result["t_co2_avoided_yr"] == pytest.approx(.4e6 * .675 / 1000 if eligible else 0)
    assert result["co2"]["attributes_not_retired_t_yr"] == 0
    assert result["co2"]["attributes_retired_t_yr"] == result["t_co2_avoided_yr"]


def test_open_access_default_window_and_daytime_share():
    from urjalens.renewables import daytime_share
    result = open_access(1e6, 1900)
    assert result["supply_hours"] == [9.0, 17.0] and result["coverage_share"] == pytest.approx(8 / 24)
    load = _load()
    share = daytime_share(load)
    assert share == pytest.approx(8 * 250 / (16 * 250 + 8 * 30))


def test_zero_export_sensitivity_and_roof_flag():
    result = solar_sweep(_load(), kwp_values=[100, 350])
    for row in result["rows"][1:]:
        assert row["zero_export"]["saving_rs_yr"] <= row["saving_rs_yr"]
    big = result["rows"][-1]
    assert big["at_roof_limit"] and big["zero_export"]["saving_rs_yr"] < big["saving_rs_yr"]


def test_cupola_induction_break_even_and_green_case():
    result = fuel_switch(1000, induction_kwh_per_t=615, solar_share=.5)
    m = result["cupola_vs_induction"]
    assert m["cupola_t_co2_per_t"] == pytest.approx(.12 * 3.1 + 35 * .675 / 1000)
    assert m["induction_grid_t_co2_per_t"] == pytest.approx(615 * .675 / 1000)
    # Coke ratio at which the cupola equals induction on today's grid.
    assert m["break_even_coke_ratio"] == pytest.approx((615 - 35) * .675 / 1000 / 3.1)
    at_coke = replace(DEFAULT, fuel_switch=replace(DEFAULT.fuel_switch, cupola_coke_ratio=m["break_even_coke_ratio"]))
    same = fuel_switch(1, at_coke, 615)["cupola_vs_induction"]
    assert same["cupola_t_co2_per_t"] == pytest.approx(same["induction_grid_t_co2_per_t"])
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


def test_open_access_dispatches_against_the_residual_after_rooftop():
    load = _load()
    plain = open_access(5e6, 1900, load_kw=load)
    solar = open_access(5e6, 1900, load_kw=load, rooftop_kwp=100)
    assert plain["dispatch"] == solar["dispatch"] == "residual"
    factor = 365 * 24 / (len(load))
    h = load.index.hour
    window = (h >= 9) & (h < 17)
    assert plain["covered_kwh_yr"] == pytest.approx(load[window].sum() * factor)
    pv = pv_profile(load.index, 100).to_numpy()
    residual = np.maximum(0, load.to_numpy() - pv)
    assert solar["covered_kwh_yr"] == pytest.approx(residual[window].sum() * factor)
    assert solar["covered_kwh_yr"] < plain["covered_kwh_yr"]            # rooftop kWh are not claimed twice
    from urjalens.tariff import rate_rs_per_kvah
    rates = rate_rs_per_kvah(load.index, DEFAULT.tariff)
    weighted = float((load.to_numpy()[window] * rates[window]).sum() / load.to_numpy()[window].sum())
    assert plain["grid_rs_per_kwh"] == pytest.approx(weighted)
    assert plain["break_even_generator_rs_per_kwh"] == pytest.approx(weighted - 1.04 - 1.99)


def test_rooftop_note_and_hypothetical_green_supply():
    result = solar_sweep(_load(), kwp_values=[100])
    assert any("Madras HC" in a for a in result["assumptions"])
    assert "hypothetical" in fuel_switch(100)["ladle_preheat"]["green_open_access"]["label"]
