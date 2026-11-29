"""Seeded minute-resolution foundry twin; ground truth never enters the detectors."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd

from .config import ALL_COLUMNS, CHANNELS, DEFAULT, PlantConfig
from .cycle import RAMP_MIN_RANGE, THERMAL_LOSS_AFTER_KWH_PER_T, THERMAL_LOSS_BASE_KWH_PER_T
from .cycle import melt_hold_profile as _profile
from .model import HEAT_LOG_COLUMNS

# Thermal losses (calibrated against Round-1 liquid SEC) and the ramp live in cycle.py.
# Assumptions: start jitter and operator tap-log uncertainty, in minutes.
START_JITTER_SD_MIN = 8.0
START_JITTER_CLIP_MIN = 15.0
LOG_JITTER_SD_MIN = 3.0
LOG_JITTER_CLIP_MIN = 5.0
# Assumptions: loaded compressor duty and cycle length.
COMPRESSOR_SHIFT_DUTY = 0.96
COMPRESSOR_CYCLE_MIN = 20
# Assumptions: APFC episodes and demo faults are deliberate validation scenarios.
APFC_FAILURE_PF_RANGE = (0.91, 0.93)
PF_NOISE_SD = 0.0008
DEMAND_EVENT_CD_SHARE = 0.96
DEMO_HOLD_MIN = 36
ANOMALY_EXTRA_KW = 35.0
# Assumptions: two-day APFC outages; day offsets are zero-based scenario anchors.
APFC_BASELINE_DAY_OFFSETS = (19, 39, 56)
APFC_EPISODE_DAYS = 2
LONG_HOLD_PRODUCTION_OFFSET = 12
LUNCH_STANDBY_SHARE = 0.20
# Scenario: a bypassed cooling interlock runs until the 05:00 pre-shift round.
COOLING_BYPASS_UNTIL_MIN = 5 * 60
TRUTH_COLUMNS = ("heat_no", "date", "grade", "tonnes_tapped", "start", "melt_end",
                 "end", "kwh", "kwh_melt", "kwh_hold", "hold_min", "cold_start")
EVENT_COLUMNS = ("event_id", "type", "detective", "start", "end", "channel", "extra_kw", "note")


@dataclass
class TwinDataset:
    readings: pd.DataFrame
    heat_log: pd.DataFrame
    truth_heats: pd.DataFrame
    events: pd.DataFrame
    phases: pd.DataFrame
    cfg: PlantConfig


_PLAN_CACHE: dict = {}


def scheduler_plan_info(cfg: PlantConfig, n_heats: int) -> dict:
    """The scheduler's MILP plan for ``n_heats`` as the twin uses it (cached per count).

    Uses the static base-load forecast and the planning heat cycle, so the twin
    follows the same plan the Scheduler page shows for a typical day. The twin's
    moulding line is planned for that day's heat count (mould supply matched to
    the count). A count that does not fit the nominal planning cycle in the shift
    (13 x 75 min > 16 h) is planned with the longest whole-slot cycle that fits;
    the twin's real heats keep their physical length and may overrun.
    """
    from .scheduler import inputs_from_config, optimise
    key = (repr(cfg), n_heats)
    if key not in _PLAN_CACHE:
        def solve(cycle_minutes=None):
            inp = inputs_from_config(cfg, date(2026, 11, 2), n_heats=n_heats, mould_sets_per_hour=None,
                                     cycle_minutes=cycle_minutes)
            inp.baseline_starts = []          # the twin needs the plan only, not a reference
            return inp, optimise(inp, time_limit_s=5.0)
        inp, result = solve()
        fallback = None
        if (result.status not in ("optimal", "time_limit") or len(result.starts) != n_heats) and n_heats > 0:
            slot = cfg.scheduler.slot_minutes
            horizon = (cfg.plant.shift_end_hour - cfg.plant.shift_start_hour) * 60
            fallback = (horizon // n_heats) // slot * slot
            if fallback > 0:
                inp, result = solve(fallback)
        if result.status not in ("optimal", "time_limit") or len(result.starts) != n_heats:
            raise ValueError(f"No feasible scheduler plan for {n_heats} heats")
        _PLAN_CACHE[key] = {"minutes": [pd.Timestamp(s).hour * 60 + pd.Timestamp(s).minute for s in result.starts],
                            "cycle_min": inp.heat_slots * inp.slot_minutes, "fallback_cycle_min": fallback}
        if len(_PLAN_CACHE) > 64:
            _PLAN_CACHE.pop(next(iter(_PLAN_CACHE)))
    return dict(_PLAN_CACHE[key])


def scheduler_plan_minutes(cfg: PlantConfig, n_heats: int) -> list[int]:
    """Start minutes of the scheduler's MILP plan for ``n_heats`` (see ``scheduler_plan_info``)."""
    return list(scheduler_plan_info(cfg, n_heats)["minutes"])


def generate(cfg: PlantConfig = DEFAULT, end_date: date | None = None) -> TwinDataset:
    """Generate ``cfg.twin.days`` complete local days, inclusive of ``end_date``."""
    t, p = cfg.twin, cfg.plant
    if t.days < 1:
        raise ValueError("twin.days must be positive")
    rng = np.random.default_rng(t.seed)
    last = pd.Timestamp(end_date or date(2026, 11, 2), tz=p.timezone)
    days = pd.date_range(last - pd.Timedelta(days=t.days - 1), last, freq="1D")
    idx = pd.date_range(days[0], periods=t.days * 1440, freq="1min", name="ts")
    data = np.zeros((len(idx), len(ALL_COLUMNS)), dtype=float)
    ci = {c: i for i, c in enumerate(ALL_COLUMNS)}
    truth, logs, events, phases = [], [], [], []

    def event(kind, detective, start, end, channel, extra, note):
        events.append((f"{kind}:{len(events) + 1:03d}", kind, detective, start, end,
                       channel, float(extra), note))

    # Fixed scenario positions scale down for short demonstration datasets.
    baseline_sundays = [i for i, d in enumerate(days) if d.day_of_week == 6 and i < t.baseline_days]
    sunday_fault = baseline_sundays[0] if baseline_sundays else None
    production_indices = [i for i, d in enumerate(days) if d.day_of_week != 6]
    long_hold_day = production_indices[min(LONG_HOLD_PRODUCTION_OFFSET, len(production_indices) - 1)] if production_indices else -1
    recent_production = [i for i in production_indices if i >= t.days - 3]
    demo_hold_day = recent_production[-1] if recent_production else -1
    apfc_starts = sorted({min(t.days - 1, n) for n in (*APFC_BASELINE_DAY_OFFSETS, max(0, t.days - 3))})
    apfc_episodes = [(a, min(t.days, a + APFC_EPISODE_DAYS), rng.uniform(*APFC_FAILURE_PF_RANGE)) for a in apfc_starts]
    schedule_cache = {}
    peak_event_recorded = False
    cooling_carry_min = 0
    minute = np.arange(1440)
    hour = minute / 60
    lunch_start, lunch_end = [int(s.split(":")[0]) * 60 + int(s.split(":")[1]) for s in t.lunch_break]
    fixed_map = {"sand_plant_moulding": "sand_plant", "fettling_shot_blast": "fettling",
                 "dust_collector": "dust_collector", "lighting_fans_day": "lighting", "office_misc": "office"}

    for di, day in enumerate(days):
        day_no = di + 1
        production = day.day_of_week != 6
        block = data[di * 1440:(di + 1) * 1440]
        phase = "baseline" if day_no <= t.baseline_days else ("reporting" if day_no >= t.reporting_start_day else "adoption")
        progress = float(np.clip((day_no - t.adopt_furnace_practice_start_day) /
                                max(1, t.adopt_furnace_practice_full_day - t.adopt_furnace_practice_start_day), 0, 1))
        adopted = [(t.adopt_idle_switch_off_day, "idle_switch_off"), (t.adopt_apfc_fix_day, "apfc_fix"),
                   (t.adopt_leak_repair_day, "leak_repair"), (t.adopt_cooling_interlock_day, "cooling_interlock"),
                   (t.adopt_furnace_practice_start_day, "furnace_practice"), (t.adopt_scheduler_day, "scheduler")]
        phases.append((day.date(), day_no, phase, ",".join(name for n, name in adopted if day_no >= n)))
        shift = production & (hour >= p.shift_start_hour) & (hour < p.shift_end_hour)
        for name, (kw, a, b) in cfg.loads.fixed.items():
            if name not in fixed_map:
                continue
            channel = fixed_map[name]
            values = kw * (production & (hour >= a) & (hour < b)) * rng.uniform(1 - t.minute_noise, 1 + t.minute_noise, 1440)
            if channel in ("sand_plant", "fettling"):
                values[(minute >= lunch_start) & (minute < lunch_end)] *= LUNCH_STANDBY_SHARE
            block[:, ci[channel]] = values
        night_kw = cfg.urjalens.night_lighting_kw if day_no >= t.adopt_idle_switch_off_day else cfg.baseline.night_lighting_kw
        block[~shift, ci["lighting"]] = night_kw
        day_heats = []
        profiles = []
        if production:
            counts, probs = zip(*t.heats_per_day_dist.items())
            n = int(rng.choice(counts, p=probs))
            follows_plan = day_no >= t.adopt_scheduler_day
            if follows_plan:
                # After adoption the shop follows the scheduler's MILP plan.
                if n not in schedule_cache:
                    schedule_cache[n] = [m / 60 for m in scheduler_plan_minutes(cfg, n)]
                targets = schedule_cache[n]
            else:
                targets = sorted(list(cfg.loads.baseline_heat_start_hours) + ([13] if n > len(cfg.loads.baseline_heat_start_hours) else []))[:n]
            cursor = 0
            grades, grade_probs = zip(*t.grade_mix.items())
            for hi, target in enumerate(targets):
                start = max(int(round(target * 60 + np.clip(rng.normal(0, START_JITTER_SD_MIN), -START_JITTER_CLIP_MIN, START_JITTER_CLIP_MIN))), cursor)
                tonnes = float(rng.uniform(*t.tonnes_tapped_range))
                grade = str(rng.choice(grades, p=grade_probs))
                median = t.hold_median_min_baseline + progress * (t.hold_median_min_after - t.hold_median_min_baseline)
                hold = max(1, int(round(min(t.hold_max_min, rng.lognormal(np.log(median), t.hold_sigma)))))
                if hi == 1 and di in (long_hold_day, demo_hold_day):
                    hold = int(t.hold_max_min) if di == long_hold_day else DEMO_HOLD_MIN
                melt_energy = tonnes * t.melt_kwh_per_t[grade] * (1 + (t.cold_start_penalty if hi == 0 else 0)) * (1 + rng.uniform(*t.lid_open_penalty_range))
                melt_energy += tonnes * (THERMAL_LOSS_BASE_KWH_PER_T + progress * (THERMAL_LOSS_AFTER_KWH_PER_T - THERMAL_LOSS_BASE_KWH_PER_T))
                power = rng.uniform(*t.melt_kw_range)
                ramp_n = int(rng.integers(*RAMP_MIN_RANGE))
                melt, hold_values = _profile(rng, melt_energy, power, ramp_n, hold, cfg)
                profiles.append((target, tonnes, grade, melt, hold_values, hold, hi))
            placements = []
            if follows_plan:
                # Place forward from the plan starts: never before the shift
                # starts; long heats push later heats back, and an overrun can
                # spill past the shift end (about 22:30 at most in practice).
                earliest = p.shift_start_hour * 60
                for target, tonnes, grade, melt, hold_values, hold, hi in profiles:
                    values = np.r_[melt, hold_values]
                    jitter = np.clip(rng.normal(0, START_JITTER_SD_MIN / 2), 0, START_JITTER_CLIP_MIN / 2)
                    start = max(int(round(target * 60 + jitter)), earliest)
                    placements.append((start, tonnes, grade, melt, hold_values, hold, hi))
                    earliest = start + len(values) + int(rng.integers(t.tap_off_min_range[0], t.tap_off_min_range[1] + 1))
                if placements and placements[-1][0] + len(placements[-1][3]) + len(placements[-1][4]) > 1440:
                    raise ValueError("Production cannot fit in the local day")
                placements.reverse()
            else:
                # Baseline: pack backwards only where needed, so actual pause
                # durations fit the operating day on one power supply.
                latest = min(1435, p.shift_end_hour * 60 + (90 if phase == "baseline" else 0))
                for target, tonnes, grade, melt, hold_values, hold, hi in reversed(profiles):
                    values = np.r_[melt, hold_values]
                    jitter = np.clip(rng.normal(0, START_JITTER_SD_MIN), -START_JITTER_CLIP_MIN, START_JITTER_CLIP_MIN)
                    start = min(int(round(target * 60 + jitter)), latest - len(values))
                    placements.append((start, tonnes, grade, melt, hold_values, hold, hi))
                    latest = start - int(rng.integers(t.tap_off_min_range[0], t.tap_off_min_range[1] + 1))
                if placements and placements[-1][0] < 0:
                    raise ValueError("Production cannot fit in the local day")
            inject_dispatch_delay = phase == "baseline" and len(profiles) == 10 and not peak_event_recorded
            for start, tonnes, grade, melt, hold_values, hold, hi in reversed(placements):
                if inject_dispatch_delay and hi >= len(profiles) - 3:
                    # A genuine avoidable dispatch failure, distinct from peak
                    # occupancy forced by a full day's production capacity.
                    start += 120
                values = np.r_[melt, hold_values]
                end = start + len(values)
                block[start:end, ci["furnace"]] = values
                melt_end = start + len(melt)
                melt_energy = float(melt.sum() / 60)
                heat_no = f"{day:%Y%m%d}-{hi + 1:02d}"
                row = (heat_no, day.date(), grade, tonnes, day + pd.Timedelta(minutes=start),
                       day + pd.Timedelta(minutes=melt_end), day + pd.Timedelta(minutes=end),
                       float(values.sum() / 60), float(melt_energy), float(hold_values.sum() / 60), float(hold), hi == 0)
                truth.append(row)
                day_heats.append(row)
                logged = row[6] + pd.Timedelta(minutes=float(np.clip(rng.normal(0, LOG_JITTER_SD_MIN), -LOG_JITTER_CLIP_MIN, LOG_JITTER_CLIP_MIN)))
                if rng.random() >= .02:
                    logged_tonnes = tonnes * 10 if rng.random() < .01 else tonnes
                    logs.append((heat_no, day.date(), grade, logged_tonnes, logged))
                if hi == 1 and di in (long_hold_day, demo_hold_day):
                    event("long_holding", "furnace_holding", row[5], row[6], "furnace", float(hold_values.mean()), "Moulds delayed: extended holding")
                if inject_dispatch_delay and hi == len(profiles) - 1:
                    peak_event_recorded = True
                    event("peak_melting", "peak_melting", day_heats[-3][4], row[5], "furnace", float(melt.mean()), "Dispatch delay pushes three heats two hours later into peak")
                cursor = end + int(rng.integers(t.tap_off_min_range[0], t.tap_off_min_range[1] + 1))

        leak_share = cfg.urjalens.compressor_leak_share if day_no >= t.adopt_leak_repair_day else cfg.baseline.compressor_leak_share
        leak_kw = cfg.loads.compressor_prod_air_kw * leak_share / (1 - leak_share)
        loaded_kw = cfg.loads.compressor_prod_air_kw + leak_kw
        unload_kw = cfg.loads.compressor_unload_kw
        # Duty preserves the Round-1 average night power (leak kW + unload kW).
        night_duty = min(1.0, leak_kw / max(1.0, loaded_kw - unload_kw))
        air_demand = shift & ~((minute >= lunch_start) & (minute < lunch_end))
        # A repaired system develops another leak over the last fortnight.
        leak_progress = np.clip((di - (t.days - 14)) / 13, 0, 1)
        night_duty = min(.85, night_duty + .35 * leak_progress)
        duty = np.where(air_demand, COMPRESSOR_SHIFT_DUTY, night_duty)
        cycle_position = ((minute + int(rng.integers(COMPRESSOR_CYCLE_MIN))) % COMPRESSOR_CYCLE_MIN + 0.5) / COMPRESSOR_CYCLE_MIN
        comp = np.where(cycle_position < duty, loaded_kw, unload_kw)
        left_on = day_no < t.adopt_idle_switch_off_day
        slip = phase == "reporting" and (rng.random() < t.slippage_compressor_nights or di == t.days - 1)
        if not left_on:
            comp[~shift] = 0
            if slip:
                comp[minute < p.shift_start_hour * 60] = np.where(cycle_position[minute < p.shift_start_hour * 60] < night_duty, loaded_kw, unload_kw)
                event("compressor_slippage", "off_shift_idle", day, day + pd.Timedelta(hours=p.shift_start_hour), "compressor", leak_kw + unload_kw, "Compressor not isolated overnight")
        block[:, ci["compressor"]] = comp
        clog_progress = np.clip((di - (t.days - 21)) / 20, 0, 1)
        block[:, ci["dust_collector"]] *= 1 + .16 * clog_progress
        if di == sunday_fault:
            event("sunday_compressor", "off_shift_idle", day, day + pd.Timedelta(days=1), "compressor", leak_kw + unload_kw, "Compressor left on over Sunday")
            # Leaks are priced during production shifts (night idle belongs to the
            # off-shift finding), so the leak truth is the next production shift.
            nxt = day + pd.Timedelta(days=1)
            event("air_leaks", "compressor_leak", nxt + pd.Timedelta(hours=p.shift_start_hour),
                  nxt + pd.Timedelta(hours=p.shift_end_hour), "compressor", leak_kw,
                  "Baseline leaks waste air during the production shift")
        if day_no < t.adopt_cooling_interlock_day:
            block[:, ci["cooling"]] = cfg.baseline.cooling_kw
        elif day_heats:
            a = int((day_heats[0][4] - day).total_seconds() / 60)
            b = min(1440, int((day_heats[-1][6] - day).total_seconds() / 60 + cfg.urjalens.cooling_after_run_h * 60))
            block[a:b, ci["cooling"]] = cfg.urjalens.cooling_kw
        if cooling_carry_min:
            block[:cooling_carry_min, ci["cooling"]] = cfg.urjalens.cooling_kw
            cooling_carry_min = 0
        if di == t.days - 2:
            # The bypass begins where the legitimate after-run ends (shift end on a
            # non-production day) and runs through the night to the pre-shift
            # check, so it is real waste whatever weekday the demo clock lands on.
            a = p.shift_end_hour * 60
            if day_heats:
                a = max(a, int((day_heats[-1][6] - day).total_seconds() / 60 + cfg.urjalens.cooling_after_run_h * 60))
            a = min(a, 1440)
            block[a:, ci["cooling"]] = cfg.urjalens.cooling_kw
            cooling_carry_min = COOLING_BYPASS_UNTIL_MIN if di + 1 < t.days else 0
            event("cooling_overnight", "cooling_after_run", day + pd.Timedelta(minutes=a), day + pd.Timedelta(days=1, minutes=cooling_carry_min), "cooling", cfg.urjalens.cooling_kw, "Cooling interlock bypassed overnight")
        if di == t.days - 3:
            a, b = 2 * 60, 3 * 60
            block[a:b, ci["office"]] += ANOMALY_EXTRA_KW
            event("office_anomaly", "anomaly", day + pd.Timedelta(minutes=a), day + pd.Timedelta(minutes=b), "office", ANOMALY_EXTRA_KW, "Unscheduled auxiliary load")
        pf = np.full(1440, cfg.urjalens.power_factor if day_no >= t.adopt_apfc_fix_day else cfg.baseline.power_factor)
        for a, b, failed_pf in apfc_episodes:
            if a <= di < b:
                pf[:] = failed_pf
            if di == a:
                event("apfc_failure", "power_factor", days[a], days[0] + pd.Timedelta(days=b), "incomer_kvar", 0, "APFC stage unavailable for two days")
        pf = np.clip(pf + rng.normal(0, PF_NOISE_SD, 1440), 0.8, 0.999)
        block[:, ci["incomer_kw"]] = block[:, :len(CHANNELS)].sum(axis=1) * (1 + p.unmetered_share)
        if di == demo_hold_day and day_heats:
            a = int((day_heats[0][5] - day).total_seconds() / 60) - 20
            # Two loads started together: only after 06:00, when the sand plant runs.
            a = max(p.shift_start_hour * 60, (a // cfg.tariff.md_interval_min) * cfg.tariff.md_interval_min)
            b = a + cfg.tariff.md_interval_min
            target_kw = DEMAND_EVENT_CD_SHARE * p.contract_demand_kva * pf[a:b]
            extra = np.maximum(0, target_kw - block[a:b, ci["incomer_kw"]])
            block[a:b, ci["sand_plant"]] += extra / (1 + p.unmetered_share)
            block[a:b, ci["incomer_kw"]] += extra
            event("demand_spike", "max_demand", day + pd.Timedelta(minutes=a), day + pd.Timedelta(minutes=b), "incomer_kw", float(extra.mean()), "Two large loads started together")
        block[:, ci["incomer_kvar"]] = block[:, ci["incomer_kw"]] * np.tan(np.arccos(pf))

    # Degradation truth is scored by condition health, never by tariff rules.
    event("filter_clogging", "dust_collector_health", days[max(0, t.days - 21)], last + pd.Timedelta(days=1),
          "dust_collector", .16 * cfg.loads.fixed["dust_collector"][0], "Fan power creeps up 16% over 21 days")
    event("leak_development", "compressor_health", days[max(0, t.days - 14)], last + pd.Timedelta(days=1),
          "compressor", 0, "No-demand loaded duty rises over 14 days after repair")
    # Independent CT and incomer error, bounded at +/-1%; truth stays pre-meter.
    data *= rng.uniform(.99, 1.01, data.shape)
    gaps = rng.random(len(idx)) < .003
    # At least one outage intersects a heat, and another is in the last week.
    if truth:
        anchor = truth[len(truth) // 3][4] + pd.Timedelta(minutes=15)
        a = int((anchor - idx[0]).total_seconds() / 60)
    else:
        a = len(idx) // 3
    for begin in (a, max(0, len(idx) - 3 * 1440 + 9 * 60)):
        gaps[begin:begin + int(rng.integers(20, 41))] = True
    data[gaps] = np.nan
    return TwinDataset(pd.DataFrame(data, index=idx, columns=ALL_COLUMNS),
        pd.DataFrame(logs, columns=HEAT_LOG_COLUMNS), pd.DataFrame(truth, columns=TRUTH_COLUMNS),
        pd.DataFrame(events, columns=EVENT_COLUMNS),
        pd.DataFrame(phases, columns=("date", "day_index", "phase", "measures_active")), cfg)


def phase_statistics(ds: TwinDataset, nominal_cycle_min: float | None = None) -> dict:
    """Per-phase production disclosure for the twin (simulated ground truth).

    Per production day: heats, liquid tonnes and good tonnes at the ASSUMED
    casting yield; counts of heat starts before the shift and power-off after
    it; mean hold minutes; and heats whose power-on time plus the mean tap time
    exceeds the nominal planning cycle. Reads the twin's truth heats, so it
    describes the generated history, not a measurement.
    """
    from .cycle import heat_cycle
    cfg = ds.cfg
    p, t = cfg.plant, cfg.twin
    nominal = heat_cycle(cfg).minutes if nominal_cycle_min is None else float(nominal_cycle_min)
    tap = float(np.mean(t.tap_off_min_range))
    truth = ds.truth_heats.copy()
    phase_of = ds.phases.set_index("date").phase
    truth["phase"] = truth.date.map(phase_of)
    start_min = truth.start.dt.hour * 60 + truth.start.dt.minute
    end_local = truth.end
    end_min = (end_local - end_local.dt.normalize()).dt.total_seconds() / 60
    end_min = end_min.where(end_local.dt.normalize() == truth.start.dt.normalize(), 1440 + end_min)
    duration = (truth.end - truth.start).dt.total_seconds() / 60
    rows = {}
    for phase in ("baseline", "adoption", "reporting"):
        mask = truth.phase == phase
        dates = ds.phases.loc[ds.phases.phase == phase, "date"]
        production_days = int(pd.Series(dates).map(lambda d: pd.Timestamp(d).day_of_week not in p.weekly_off_days).sum())
        h = truth.loc[mask]
        liquid = float(h.tonnes_tapped.sum())
        rows[phase] = {
            "days": int(len(dates)), "production_days": production_days, "heats": int(len(h)),
            "heats_per_day": len(h) / production_days if production_days else None,
            "liquid_t_per_day": liquid / production_days if production_days else None,
            "good_t_per_day": liquid * p.casting_yield / production_days if production_days else None,
            "starts_before_shift": int((start_min[mask] < p.shift_start_hour * 60).sum()),
            "ends_after_shift": int((end_min[mask] > p.shift_end_hour * 60).sum()),
            "mean_hold_min": float(h.hold_min.mean()) if len(h) else None,
            "heats_over_nominal_cycle": int((duration[mask] + tap > nominal).sum()),
        }
    return {"phases": rows, "nominal_cycle_min": nominal, "casting_yield": p.casting_yield,
            "yield_label": f"good tonnes at an assumed {p.casting_yield:.0%} casting yield (not measured)",
            "shift": f"{p.shift_start_hour:02d}:00-{p.shift_end_hour:02d}:00",
            "over_cycle_rule": f"power-on minutes + mean tap {tap:g} min > nominal cycle {nominal:g} min",
            "wording": "Production-adjusted on the twin, with the same assumed yield.",
            "provenance": "simulated"}


def demo_heat(ds: TwinDataset, heat_no: str | None = None) -> dict | None:
    """The scripted long-hold demo heat (H2 on the last production day) from the truth log."""
    events = ds.events.loc[ds.events.type == "long_holding"]
    if heat_no is None:
        if events.empty:
            return None
        last = events.sort_values("start").iloc[-1]
        match = ds.truth_heats.loc[ds.truth_heats.melt_end == last.start]
    else:
        match = ds.truth_heats.loc[ds.truth_heats.heat_no == heat_no]
    if match.empty:
        return None
    heat = match.iloc[0]
    target = ds.cfg.heat_targets.practice_sec_kwh_per_t.get(heat.grade)
    return {"heat_no": heat.heat_no, "grade": heat.grade, "start": heat.start.isoformat(),
            "melt_end": heat.melt_end.isoformat(), "end": heat.end.isoformat(), "hold_min": float(heat.hold_min),
            "kwh": float(heat.kwh), "kwh_hold": float(heat.kwh_hold), "tonnes": float(heat.tonnes_tapped),
            "sec_kwh_per_t": float(heat.kwh / heat.tonnes_tapped), "practice_target_kwh_per_t": target,
            "provenance": "simulated"}
