"""Energy conservation, tariff integration, MD and non-production handling."""

import numpy as np
import pandas as pd
import pytest

from urjalens.aggregate import apparent_kva, daily_summary, to_resolution, interpolate_short_gaps
from urjalens.model import DAILY_COLUMNS
from urjalens.tariff import energy_charge_rs


def test_daily_accounting(twin, detected):
    daily = daily_summary(twin.readings, detected, twin.phases, twin.cfg)
    assert tuple(daily.columns) == DAILY_COLUMNS
    assert len(daily) == twin.cfg.twin.days
    assert daily.kwh.sum() == pytest.approx(interpolate_short_gaps(twin.readings.incomer_kw).sum() / 60)
    assert daily.kwh_furnace.sum() == pytest.approx(interpolate_short_gaps(twin.readings.furnace).sum() / 60)
    assert daily.liquid_t.sum() == pytest.approx(detected.loc[detected.tonnes.between(.5, 3), "tonnes"].sum())
    assert daily.production_day.dtype == bool
    assert (daily.cost_rs > 0).all()
    assert (daily.production_day == (daily.heats > 0)).all()
    assert daily.loc[~daily.production_day, "sec_kwh_per_t_good"].isna().all()
    assert (daily.loc[~daily.production_day, "good_t"] == 0).all()
    r = interpolate_short_gaps(twin.readings).dropna()
    pf = r.incomer_kw / apparent_kva(r)
    assert daily.cost_rs.sum() == pytest.approx(energy_charge_rs(r.incomer_kw, pf, twin.cfg.tariff))
    np.testing.assert_allclose(daily.coverage, twin.readings.incomer_kw.notna().resample("1D").mean())


@pytest.mark.parametrize("resolution,minutes", [("1min", 1), ("15min", 15), ("1h", 60), ("1d", 1440)])
def test_resolutions_conserve_energy(twin, resolution, minutes):
    r = twin.readings.iloc[:2880].fillna(0)  # finite resampling conservation case
    out = to_resolution(r, resolution)
    np.testing.assert_allclose(out.sum() * minutes / 60, r.sum() / 60)
    assert out.index[0] == r.index[0] and out.index.name == "ts"


def test_demand_is_block_average(twin, detected):
    r = twin.readings.iloc[:1440].copy()
    r.loc[:, ["incomer_kw", "incomer_kvar"]] = 0
    r.loc[r.index[:1], "incomer_kw"] = 1500
    out = daily_summary(r, detected.iloc[:0], twin.phases, twin.cfg)
    assert out.max_demand_kva.iloc[0] == pytest.approx(100)
    assert not out.production_day.iloc[0] and pd.isna(out.sec_kwh_per_t_good.iloc[0])
    with pytest.raises(ValueError):
        to_resolution(r, "30min")


def test_missing_logs_do_not_make_a_nonproduction_day(twin, detected):
    h = detected.copy()
    h["tonnes"] = np.nan
    daily = daily_summary(twin.readings, h, twin.phases, twin.cfg)
    assert daily.loc[daily.heats > 0, "production_day"].all()
    assert daily.sec_kwh_per_t_good.isna().all()


def test_gap_coverage_and_no_scaling(twin, detected):
    r = twin.readings.iloc[:1440].copy()
    r[:] = 100.
    r.iloc[10:15] = np.nan  # Exactly five minutes: fully interpolated.
    r.iloc[200:400] = np.nan  # Long gap: all 200 minutes excluded.
    daily = daily_summary(r, detected.iloc[:0], twin.phases, twin.cfg)
    assert len(daily) == 1 and daily.coverage.iloc[0] == pytest.approx(1235/1440)
    assert daily.coverage.iloc[0] < .9
    assert daily.kwh.iloc[0] == pytest.approx(1240*100/60)
    filled = interpolate_short_gaps(r)
    assert filled.iloc[10:15].notna().all().all()
    assert filled.iloc[200:400].isna().all().all()
