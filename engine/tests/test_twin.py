"""Twin schema, reproducibility, physical accounting and Round-1 calibration."""

from dataclasses import replace
from datetime import date
from time import perf_counter

import numpy as np
import pandas as pd
import pytest

from urjalens.aggregate import apparent_kva
from urjalens.config import ALL_COLUMNS, CHANNELS
from urjalens.model import HEAT_LOG_COLUMNS
from urjalens.tariff import band_mask
from urjalens.twin import generate


def test_schema_and_phases(twin):
    r = twin.readings
    assert tuple(r.columns) == ALL_COLUMNS
    assert tuple(twin.heat_log.columns) == HEAT_LOG_COLUMNS
    assert len(r) == twin.cfg.twin.days * 1440
    assert r.index.name == "ts" and str(r.index.tz) == "Asia/Kolkata"
    assert r.index[-1].date() == date(2026, 11, 2)
    assert r.index.is_unique and r.index.is_monotonic_increasing
    assert (r.index[1:] - r.index[:-1] == pd.Timedelta(minutes=1)).all()
    assert all(dtype == np.dtype("float64") for dtype in r.dtypes)
    assert not np.isinf(r.to_numpy()).any() and (r.dropna() >= 0).all().all()
    assert .003 <= r.incomer_kw.isna().mean() <= .005
    assert twin.truth_heats.cold_start.dtype == bool
    assert twin.phases.phase.value_counts().to_dict() == {"baseline": 60, "adoption": 30, "reporting": 30}
    assert twin.phases.day_index.tolist() == list(range(1, 121))
    assert twin.phases.loc[77, "measures_active"].endswith("scheduler")
    assert not pd.DatetimeIndex(twin.truth_heats.start).day_of_week.isin([6]).any()


def test_determinism_and_seed(twin):
    same = generate(twin.cfg)
    assert pd.util.hash_pandas_object(twin.readings).equals(pd.util.hash_pandas_object(same.readings))
    for name in ("heat_log", "truth_heats", "events", "phases"):
        pd.testing.assert_frame_equal(getattr(twin, name), getattr(same, name))
    changed = generate(replace(twin.cfg, twin=replace(twin.cfg.twin, seed=43)))
    assert not twin.readings.equals(changed.readings)


@pytest.mark.parametrize("phase,target,site,pf_bounds,peak_bounds", [
    # TN peaks 06-10 and 18-22 both fall inside the two-shift day.
    # Baseline ~48%, reporting ~42%: the plan avoids peaks only as far as 12 cycles allow.
    # GPG 50 / Otto Junker holding (70-130 kW, mean 100) and empty-tap loss (5.4 -> 3.4 kWh/t).
    ("baseline", 614.3, 1455, (0.94, 0.955), (0.44, 0.52)),
    ("reporting", 603.5, 1345, (0.98, 1), (0.38, 0.46)),
])
def test_calibration(twin, phase, target, site, pf_bounds, peak_bounds):
    dates = set(twin.phases.loc[twin.phases.phase == phase, "date"])
    r = twin.readings[np.isin(twin.readings.index.date, list(dates))]
    h = twin.truth_heats[twin.truth_heats.date.isin(dates)]
    tonnes = h.tonnes_tapped.sum()
    assert r.furnace.sum() / 60 / tonnes == pytest.approx(target, rel=0.02)
    assert r.incomer_kw.sum() / 60 / (tonnes * twin.cfg.plant.casting_yield) == pytest.approx(site, rel=0.05)
    pf = r.incomer_kw.sum() / apparent_kva(r).sum()
    assert pf_bounds[0] <= pf <= pf_bounds[1]
    peak = band_mask(r.index, twin.cfg.tariff, "peak")
    share = r.loc[peak, "incomer_kw"].sum() / r.incomer_kw.sum()
    assert peak_bounds[0] <= share < peak_bounds[1]


def test_energy_and_operator_log(twin):
    observed = twin.readings.dropna()
    ratio = observed.incomer_kw / (observed.loc[:, CHANNELS].sum(axis=1) * (1 + twin.cfg.plant.unmetered_share))
    # Independent uniform(0.99, 1.01) CT and incomer errors: exact ratio range is [0.99/1.01, 1.01/0.99].
    assert ratio.between(0.99 / 1.01, 1.01 / 0.99).all()  # independent bounded CT / incomer errors
    truth = twin.truth_heats
    np.testing.assert_allclose(truth.kwh, truth.kwh_melt + truth.kwh_hold)
    assert truth.kwh.sum() == pytest.approx(twin.readings.furnace.sum() / 60, rel=.01)
    assert (truth.start < truth.melt_end).all() and (truth.melt_end < truth.end).all()
    assert ((truth.start.iloc[1:].reset_index(drop=True) - truth.end.iloc[:-1].reset_index(drop=True)) >= pd.Timedelta(minutes=4)).all()
    joined = twin.heat_log.merge(truth[["heat_no", "end"]], on="heat_no")
    error = (joined.logged_at - joined.end).dt.total_seconds().abs()
    assert .01 < 1 - len(twin.heat_log)/len(truth) < .035
    assert .003 < (twin.heat_log.tonnes_tapped > 3).mean() < .025
    assert error.max() <= 5 * 60
    assert (truth.hold_min == 45).any()


def test_events_and_performance(twin):
    recent = twin.events[twin.events.start >= twin.readings.index[-1].normalize() - pd.Timedelta(days=2)]
    assert recent.detective.nunique() >= 3
    apfc = twin.events[twin.events.type == "apfc_failure"]
    assert len(apfc) in (3, 4)
    assert ((apfc.end - apfc.start) >= pd.Timedelta(days=2)).all()
    assert (apfc.start.dt.date.isin(twin.phases.loc[twin.phases.phase == "reporting", "date"])).any()
    start = perf_counter()
    generate(twin.cfg)
    assert perf_counter() - start < 15


def test_short_horizon_and_invalid_days(twin):
    cfg = replace(twin.cfg, twin=replace(twin.cfg.twin, days=3))
    assert len(generate(cfg, date(2026, 11, 1)).readings) == 3 * 1440
    with pytest.raises(ValueError):
        generate(replace(cfg, twin=replace(cfg.twin, days=0)))


def test_imperfections_and_degradation_have_meter_evidence(twin):
    r = twin.readings
    missing = r.incomer_kw.isna().to_numpy()
    edges = np.flatnonzero(np.diff(np.r_[False, missing, False]))
    outages = [(a, b) for a, b in zip(edges[::2], edges[1::2]) if b-a > 5]
    assert len(outages) == 2 and all(20 <= b-a <= 40 for a, b in outages)
    assert any(r.index[a] >= r.index[-1]-pd.Timedelta(days=7) for a, b in outages)
    assert any(((twin.truth_heats.start < r.index[b]) & (twin.truth_heats.end > r.index[a])).any() for a, b in outages)
    pause_counts, off_pauses = [], 0
    for heat in twin.truth_heats.itertuples(index=False):
        melt = r.furnace.loc[heat.start+pd.Timedelta(minutes=3):heat.melt_end-pd.Timedelta(minutes=1)].dropna()
        pause = (melt < 750).to_numpy()
        e = np.flatnonzero(np.diff(np.r_[False, pause, False]))
        pause_counts.append(len(e)//2)
        off_pauses += sum(melt.iloc[a:b].max() < 40 for a, b in zip(e[::2], e[1::2]))
    assert np.mean(pause_counts) == pytest.approx(3, abs=.15)
    assert .25 < off_pauses / sum(pause_counts) < .35
    assert {"filter_clogging", "leak_development"} <= set(twin.events.type)
    daily_fan = r.dust_collector.where(r.dust_collector > 5).resample("1D").median()
    assert .12 < daily_fan.iloc[-1] / daily_fan.iloc[-22] - 1 < .18


def test_reporting_heats_follow_the_plan_and_never_start_before_six(twin):
    from urjalens.twin import scheduler_plan_minutes
    dates = set(twin.phases.loc[twin.phases.phase == "reporting", "date"])
    h = twin.truth_heats[twin.truth_heats.date.isin(dates)]
    minutes = h.start.dt.hour * 60 + h.start.dt.minute
    assert len(h) and (minutes >= 6 * 60).all()
    ends = h.end.dt.hour * 60 + h.end.dt.minute
    assert ends.max() <= 22 * 60 + 45                 # overruns spill at most to about 22:30
    # Each day's first heat starts at (or a few minutes after) the plan's first start.
    for day, g in h.groupby("date"):
        plan = scheduler_plan_minutes(twin.cfg, len(g))
        first = g.start.min()
        assert 0 <= first.hour * 60 + first.minute - plan[0] <= 8
    spike = twin.events.loc[twin.events.type == "demand_spike"]
    assert (spike.start.dt.hour >= 6).all()



def test_phase_statistics_disclosure(twin):
    from urjalens.twin import phase_statistics
    stats = phase_statistics(twin)
    assert set(stats["phases"]) == {"baseline", "adoption", "reporting"}
    assert stats["nominal_cycle_min"] == 75 and "assumed" in stats["yield_label"]
    for phase, row in stats["phases"].items():
        h = twin.truth_heats[twin.truth_heats.date.isin(set(twin.phases.loc[twin.phases.phase == phase, "date"]))]
        assert row["heats"] == len(h)
        assert row["good_t_per_day"] == pytest.approx(row["liquid_t_per_day"] * 0.65)
        assert 10 <= row["heats_per_day"] <= 13
    # After adoption no heat starts before 06:00 (the plan respects the shift).
    assert stats["phases"]["reporting"]["starts_before_shift"] == 0
    assert stats["phases"]["baseline"]["mean_hold_min"] > stats["phases"]["reporting"]["mean_hold_min"]


def test_scripted_demo_events_survive_the_five_minute_plan():
    from urjalens.twin import demo_heat, scheduler_plan_info
    ds = generate(end_date=date(2026, 11, 28))
    h2 = demo_heat(ds)
    assert h2["heat_no"] == "20261128-02" and h2["hold_min"] == 36
    assert 900 < h2["kwh"] < 1000 and 610 < h2["sec_kwh_per_t"] < 660 and h2["practice_target_kwh_per_t"] == 600
    types = set(ds.events.type)
    assert {"long_holding", "compressor_slippage", "demand_spike", "cooling_overnight"} <= types
    spike = ds.events.loc[ds.events.type == "demand_spike"].iloc[0]
    assert spike.start.date() == date(2026, 11, 28) and spike.start.hour >= 6
    # 13 heats do not fit the 75-min cycle in 16 h: the twin plans them with 70 min.
    info = scheduler_plan_info(ds.cfg, 13)
    assert info["fallback_cycle_min"] == 70 and len(info["minutes"]) == 13
