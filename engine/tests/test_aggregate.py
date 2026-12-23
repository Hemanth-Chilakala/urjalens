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
    # Production status comes from the calendar (Sunday off), not detected heats.
    weekday = pd.to_datetime(daily.date).dt.day_of_week
    assert (daily.production_day == (weekday != 6)).all()
    assert (daily.loc[daily.production_day, "heats"] > 0).all()   # the twin produces on every calendar day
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
    # R2-D11: a calendar production day (Monday) stays a production day without
    # detected heats; it has no intensity and the M&V gate excludes it.
    assert out.production_day.iloc[0] and out.production_source.iloc[0] == "calendar"
    assert pd.isna(out.sec_kwh_per_t_good.iloc[0])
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


def test_production_status_survives_losing_all_heat_detections(twin, detected):
    from urjalens.mv import coverage_gate
    day = pd.Timestamp(twin.phases.date.iloc[1])                 # a weekday
    starts = pd.DatetimeIndex(detected.start).tz_convert(twin.cfg.plant.timezone)
    lost = detected.loc[starts.normalize().date != day.date()]
    daily = daily_summary(twin.readings, lost, twin.phases, twin.cfg, heat_log=twin.heat_log)
    row = daily.loc[daily.date == day.date()].iloc[0]
    assert row.production_day and row.heats == 0 and row.heats_logged > 0
    assert row.production_source == "calendar+heat_log"
    mask, excluded = coverage_gate(daily)
    reason = next(e for e in excluded if e["date"] == str(day.date()))
    assert reason["code"] == "no_heats_detected" and reason["check"] == "heat-data"
    # A Sunday stays idle unless the log or the meter shows production.
    sunday = daily.loc[pd.to_datetime(daily.date).dt.day_of_week == 6].iloc[0]
    assert not sunday.production_day and sunday.production_source == "none"


def test_unresolved_incomer_minutes_and_paired_pf(twin, detected):
    from urjalens.aggregate import unresolved_incomer_minutes
    # Internal <=5 min gap resolves; 6 min gap and edge NaN and dropped rows do not.
    r = twin.readings.iloc[:1440].copy()
    r[:] = 100.0
    r.iloc[10:15] = np.nan      # 5-min internal: interpolated
    r.iloc[100:106] = np.nan    # 6-min internal: unresolved
    r.iloc[0:1] = np.nan        # edge: unresolved
    dropped = r.drop(r.index[500:510])  # 10 dropped timestamps
    unres = unresolved_incomer_minutes(dropped, tz=twin.cfg.plant.timezone)
    day = dropped.index[0].date()
    assert unres[day] == 17

    # Missing kvar on 60 minutes must never inflate power factor above 1.0.
    r2 = twin.readings.iloc[:1440].copy()
    r2["incomer_kw"] = 100.0
    r2["incomer_kvar"] = 75.0   # exact PF 0.80
    r2.iloc[60:120, r2.columns.get_loc("incomer_kvar")] = np.nan
    d2 = daily_summary(r2, detected.iloc[:0], twin.phases, twin.cfg)
    assert d2.power_factor.iloc[0] == pytest.approx(0.80)
    assert d2.power_factor.iloc[0] <= 1.0

    # All-NaN day reports NaN kWh/cost rather than 0.0.
    r3 = twin.readings.iloc[:1440].copy()
    r3[["incomer_kw", "incomer_kvar"]] = np.nan
    d3 = daily_summary(r3, detected.iloc[:0], twin.phases, twin.cfg)
    assert pd.isna(d3.kwh.iloc[0]) and pd.isna(d3.cost_rs.iloc[0])


def test_daily_sec_and_peak_share_require_complete_data(twin, detected):
    daily = daily_summary(twin.readings, detected, twin.phases, twin.cfg, heat_log=twin.heat_log)
    # Any day with fewer matched weights than detected heats must have NaN SEC.
    incomplete_weights = daily.production_day & (daily.heats_matched < daily.heats)
    assert incomplete_weights.any()
    assert daily.loc[incomplete_weights, "sec_kwh_per_t_good"].isna().all()
    # Any day with unresolved incomer minutes must have NaN SEC and NaN peak_share.
    unres = daily.attrs["unresolved_incomer_min"]
    has_unres = daily.date.map(lambda d: unres.get(d, 0) > 0)
    assert has_unres.any()
    assert daily.loc[has_unres, "sec_kwh_per_t_good"].isna().all()
    assert daily.loc[has_unres, "peak_share"].isna().all()

