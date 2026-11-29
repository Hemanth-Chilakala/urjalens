"""Monthly bill on sparse minute data (R2SOL10) and the TN owner options (R2-D9)."""

import numpy as np
import pandas as pd
import pytest

from urjalens.config import TN_HT_2025_26
from urjalens.tariff import contract_demand_rightsizing, green_tariff_option, monthly_bill

T = TN_HT_2025_26


def _frame(start, minutes, kw=60.0, kvar=0.0):
    idx = pd.date_range(start, periods=minutes, freq="min", tz="Asia/Kolkata", name="ts")
    return pd.DataFrame({"incomer_kw": kw, "incomer_kvar": kvar}, index=idx)


def test_sparse_rows_use_the_known_cadence_and_incomplete_blocks_set_no_md():
    # Two valid 60 kW minutes 15 minutes apart: 2 kWh, not 30 kWh, and no MD block.
    r = _frame("2026-11-02 10:00", 16)
    r.iloc[1:15] = np.nan
    bill = monthly_bill(r, T, 1900)
    assert bill["kwh"] == pytest.approx(2.0)
    assert bill["md_kva"] == 0.0 and bill["billable_kva"] == pytest.approx(1710)
    assert bill["status"] == "partial" and bill["coverage"]["valid_samples"] == 2
    assert bill["coverage"]["expected_samples"] == 16 and bill["coverage"]["md_blocks_complete"] == 0
    assert bill["electricity_tax_included"] is False
    # A configurable minimum lets a block with 1 valid minute count (sensitivity only).
    loose = monthly_bill(r, T, 1900, md_min_valid_minutes=1)
    assert loose["md_kva"] == pytest.approx(60.0)


def test_complete_blocks_band_kwh_and_floor_only_status():
    r = _frame("2026-11-02 05:00", 120, kw=600.0)               # 05:00-07:00: normal then peak
    bill = monthly_bill(r, T, 1900)
    assert bill["status"] == "ok" and bill["md_kva"] == pytest.approx(600)
    assert bill["kwh_by_band"]["normal"] == pytest.approx(600) and bill["kwh_by_band"]["peak"] == pytest.approx(600)
    assert bill["kwh_by_band"]["night"] == 0 and sum(bill["kwh_by_band"].values()) == pytest.approx(bill["kwh"])
    assert bill["energy_rs"] == pytest.approx(600 * 7.5 + 600 * 7.5 * 1.25)
    empty = monthly_bill(r.iloc[:0], T, 1900)
    assert empty["status"] == "estimated_floor_only" and empty["md_kva"] is None
    assert empty["total_rs"] == pytest.approx(1710 * 608) and empty["kwh_by_band"]["peak"] == 0
    nan_only = r.copy()
    nan_only[:] = np.nan
    assert monthly_bill(nan_only, T, 1900)["status"] == "estimated_floor_only"


def test_monthly_bill_applies_the_pf_tier():
    kw = 100.0
    kvar = kw * np.tan(np.arccos(0.80))
    bill = monthly_bill(_frame("2026-11-02 11:00", 60, kw=kw, kvar=kvar), T, 1900)
    assert bill["pf"] == pytest.approx(0.80)
    assert bill["pf_penalty_rs"] == pytest.approx(bill["energy_rs"] * 0.15)       # 10 points x 1.5%


def test_contract_demand_rightsizing_formula_and_levy_risk():
    mds = [1663.0] * 12
    out = contract_demand_rightsizing(mds, T, 1900)
    rows = {r["contract_demand_kva"]: r for r in out["rows"]}
    assert rows[1800]["saving_rs_yr"] == pytest.approx((1710 - 1663) * 608 * 12)     # about Rs 3.4 lakh
    assert rows[1750]["saving_rs_yr"] == pytest.approx((1710 - 1663) * 608 * 12)
    assert rows[1850]["saving_rs_yr"] == pytest.approx((1710 - 1665) * 608 * 12)
    assert out["in_headline"] is False and not any(r["levy_risk"] for r in out["rows"])
    spike = contract_demand_rightsizing(mds[:-1] + [1824.5], T, 1900)["rows"]
    assert [r["levy_risk"] for r in spike] == [False, True, True]
    with pytest.raises(ValueError):
        contract_demand_rightsizing([], T, 1900)


def test_green_tariff_is_market_based_scope2_only():
    g = green_tariff_option(T, 0.675, annual_kwh=1e6)
    assert g["extra_rs_per_kwh"] == pytest.approx(0.75)
    assert g["rs_per_t_co2"] == pytest.approx(1111.11, rel=1e-4)
    assert g["annual_extra_rs"] == pytest.approx(750_000) and "not CBAM" in g["scope"]
    assert "3.1.1.12" in g["source"]
