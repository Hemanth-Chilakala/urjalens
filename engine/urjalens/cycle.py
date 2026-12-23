"""Heat-cycle physics shared by the twin and the scheduler.

The scheduler plans with a heat cycle derived from the same physics that the
twin uses to generate furnace signatures: melt at melt kW with in-heat charging
and sampling pauses, the after-practice hold, then tap/turnaround. The cycle
length is a quantile (p75 by default) of a seeded sample of after-adoption
heats, so the plan leaves room for an ordinary long heat.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from math import ceil
from statistics import NormalDist

import numpy as np
from scipy.signal import lfilter

from .config import DEFAULT, PlantConfig

# Assumptions shared with the twin: ramp duration and empty-turnaround lining loss.
# Sources (shared with web/src/lab/thermal.ts): UK Good Practice Guide 50 (ETSU,
# revised Feb 2000) Fig. 11 (50 kW lid-shut empty/holding at 1.5 t) and Table 4
# (+32 kW meter power for open-lid radiation, scaled from 6 t), plus p. 9 (10%
# cold-start penalty -> 85 kWh cap). Using empty-lining decay cap * (1 - exp(-t/tau))
# at the twin's mean 6-min tap/turnaround (4-8 min) and mean 1.45 t tapped weight:
# - lid open  (80 kW, cap 170 kWh, tau 127.5 min): 7.815 kWh / 1.45 t = 5.39 -> 5.4 kWh/t
# - lid shut  (50 kW, cap  85 kWh, tau 102.0 min): 4.856 kWh / 1.45 t = 3.35 -> 3.4 kWh/t
# Replaces Round-1's calibrated 22.0 -> 8.0 kWh/t (14 kWh/t drop unsupported by 6-min idle).
RAMP_MIN_RANGE = (2, 3)
THERMAL_LOSS_BASE_KWH_PER_T = 5.4
THERMAL_LOSS_AFTER_KWH_PER_T = 3.4
# Assumption: sample size and seed offset for the planning-cycle statistic.
CYCLE_SAMPLE_HEATS = 600
CYCLE_SEED_OFFSET = 7919
_NORMAL = NormalDist()


def capped_lognormal_mean_min(median: float, sigma: float, cap: float, n: int = 20_000) -> float:
    """Exact deterministic expectation of max(1, round(min(cap, lognormal(ln(median), sigma))))."""
    mu = float(np.log(median))
    total = 0.0
    for i in range(n):
        x = float(np.exp(mu + sigma * _NORMAL.inv_cdf((i + 0.5) / n)))
        total += max(1, int(round(min(cap, x))))
    return total / n


def furnace_sec_physics(cfg: PlantConfig = DEFAULT) -> dict:
    """First-principles furnace liquid-SEC baseline and derived reduction from twin + GPG 50 physics.

    Uses the twin's grade mix, melt benchmark, heat-1 cold start, unchanged
    lid-open melt penalty, empty-turnaround lining loss (``THERMAL_LOSS_*``),
    capped-lognormal hold durations and sourced ``hold_kw_range``. Evaluates
    the reduction per heat at ``cfg.plant.tonnes_per_heat`` (the annual model's
    nominal heat size) times heats/year so every line telescopes cleanly.
    """
    t, p = cfg.twin, cfg.plant
    hold_lo, hold_hi = float(t.hold_kw_range[0]), float(t.hold_kw_range[1])
    hold_kw = 0.5 * (hold_lo + hold_hi)
    hold_base_min = capped_lognormal_mean_min(t.hold_median_min_baseline, t.hold_sigma, t.hold_max_min)
    hold_after_min = capped_lognormal_mean_min(t.hold_median_min_after, t.hold_sigma, t.hold_max_min)
    avoided_hold_min = hold_base_min - hold_after_min
    tph = float(p.tonnes_per_heat)
    heats_yr = int(p.production_days_per_year * p.heats_per_day)
    liquid_yr = float(heats_yr * tph)

    melt_avg = sum(float(t.melt_kwh_per_t[g]) * float(w) for g, w in t.grade_mix.items())
    cold_avg = melt_avg * float(t.cold_start_penalty) / float(p.heats_per_day)
    lid_open_avg = (melt_avg + cold_avg) * float(np.mean(t.lid_open_penalty_range))
    tap_base = float(THERMAL_LOSS_BASE_KWH_PER_T)
    tap_after = float(THERMAL_LOSS_AFTER_KWH_PER_T)
    hold_base_per_t = (hold_base_min / 60.0) * hold_kw / tph
    base_sec = melt_avg + cold_avg + lid_open_avg + tap_base + hold_base_per_t

    avoided_hold_kwh_heat = (avoided_hold_min / 60.0) * hold_kw
    avoided_hold_kwh_t = avoided_hold_kwh_heat / tph
    lid_turn_kwh_t = tap_base - tap_after
    lid_turn_kwh_heat = lid_turn_kwh_t * tph
    total_cut_heat = avoided_hold_kwh_heat + lid_turn_kwh_heat
    total_cut_t = total_cut_heat / tph
    after_sec = base_sec - total_cut_t
    cons_sec = base_sec - 0.5 * total_cut_t

    # Uncertainty bounds tied to the sourced holding range (no melt-phase lid claim).
    pess_sec = base_sec - ((avoided_hold_min / 60.0) * hold_lo / tph)
    opt_sec = base_sec - ((avoided_hold_min / 60.0) * hold_hi / tph + lid_turn_kwh_t)

    return {
        "hold_kw_low": hold_lo,
        "hold_kw_mean": hold_kw,
        "hold_kw_high": hold_hi,
        "hold_mean_min_baseline": hold_base_min,
        "hold_mean_min_after": hold_after_min,
        "avoided_hold_min_per_heat": avoided_hold_min,
        "tonnes_per_heat": tph,
        "heats_per_year": heats_yr,
        "liquid_t_per_year": liquid_yr,
        "baseline_melt_kwh_per_t": melt_avg,
        "baseline_cold_start_kwh_per_t": cold_avg,
        "baseline_lid_open_kwh_per_t": lid_open_avg,
        "baseline_tap_loss_kwh_per_t": tap_base,
        "baseline_hold_kwh_per_t": hold_base_per_t,
        "thermal_loss_base_kwh_per_t": tap_base,
        "thermal_loss_after_kwh_per_t": tap_after,
        "avoided_hold_kwh_per_heat": avoided_hold_kwh_heat,
        "avoided_hold_kwh_per_t_liquid": avoided_hold_kwh_t,
        "avoided_hold_kwh_per_yr": avoided_hold_kwh_heat * heats_yr,
        "lid_turnaround_kwh_per_heat": lid_turn_kwh_heat,
        "lid_turnaround_kwh_per_t_liquid": lid_turn_kwh_t,
        "lid_turnaround_kwh_per_yr": lid_turn_kwh_heat * heats_yr,
        "total_reduction_kwh_per_heat": total_cut_heat,
        "total_reduction_kwh_per_t_liquid": total_cut_t,
        "total_reduction_kwh_per_yr": total_cut_heat * heats_yr,
        "baseline_sec_kwh_per_t_liquid": base_sec,
        "after_sec_kwh_per_t_liquid": after_sec,
        "conservative_sec_kwh_per_t_liquid": cons_sec,
        "uncertainty_sec_after": (round(pess_sec, 1), round(after_sec, 1), round(opt_sec, 1)),
        "sources": (
            "UK Good Practice Guide 50 (ETSU, revised Feb 2000) Fig. 11, Table 4 & p. 9; "
            "Otto Junker 15 t holding losses scaled by surface area."
        ),
        "note": (
            "Gross shorter-hold scenario assuming removed hold time becomes no extra empty wait "
            "(no extra standby or lining loss). Avoided holding uses capped-lognormal mean hold minutes x mean hold kW "
            "(in-heat sampling dips reduce twin holding by ~0.2 kWh/heat). "
            "Melt-phase lid_open_penalty (2-4%) is held unchanged: scrap charging requires opening the lid. "
            "In the annual pricing profile the slot shape keeps total heat energy but approximates the ToD price."
        ),
        "provenance": "modelled",
    }


def melt_hold_profile(rng, energy, power, ramp_n, hold, cfg):
    """Minute furnace kW: ramp, melt with 2-4 pauses (energy conserved), then hold."""
    ramp = power * np.arange(1, ramp_n + 1) / (ramp_n + 1)
    pauses = []
    for _ in range(int(rng.integers(2, 5))):
        off = rng.random() < 0.30
        length = int(rng.integers(2, 7 if off else 6))
        pauses.append(np.full(length, rng.uniform(0, 25) if off else power * rng.uniform(.25, .60)))
    remainder = energy * 60 - ramp.sum() - sum(v.sum() for v in pauses)
    count = max(4, int(np.ceil(remainder / power)))
    wander = lfilter([1], [1, -.88], rng.normal(0, .006, count))
    full = power * np.clip(1 + wander + rng.normal(0, .006, count), .97, 1.03)
    full *= remainder / full.sum()
    cuts = np.linspace(5, count - 5, len(pauses)).astype(int)
    parts, cursor = [ramp], 0
    for cut, pause in zip(cuts, pauses):
        parts.extend((full[cursor:cut], pause))
        cursor = cut
    parts.append(full[cursor:])
    melt = np.concatenate(parts)
    lo, hi = cfg.twin.hold_kw_range
    holding = np.clip(rng.uniform(lo + 20, hi - 20) +
                      lfilter([1], [1, -.8], rng.normal(0, 8, hold)), lo, hi)
    if hold >= 5 and rng.random() < .35:
        a = int(rng.integers(1, hold - 2))
        holding[a:a + int(rng.integers(1, 4))] = rng.uniform(0, 20)
    return melt, holding


@dataclass(frozen=True)
class HeatCycle:
    minutes: int                 # planned occupancy = slots x slot_minutes
    slots: int
    slot_minutes: int
    quantile: float
    quantile_minutes: float      # the sampled cycle statistic before slot rounding
    melt_kw: float
    hold_kw: float
    kwh_per_heat: float
    profile_kw: tuple            # per-slot kW: melt slots, hold slot(s), 0 for the tap slot(s)
    melt_slots: int
    hold_slots: int
    tap_slots: int
    basis: str
    rounding: str = "up"         # "up" | "nearest" | "fixed" (planning_cycle_min given)
    rounding_policy: str = ""    # disclosed rule, e.g. "p75 71.3 min rounded up to 15 x 5 min = 75 min"

    def to_dict(self) -> dict:
        d = asdict(self)
        d["profile_kw"] = list(self.profile_kw)
        return d


def _sample_cycles(cfg: PlantConfig) -> np.ndarray:
    """Seeded after-adoption heats: melt + pauses + hold + tap minutes."""
    t, p = cfg.twin, cfg.plant
    rng = np.random.default_rng(t.seed + CYCLE_SEED_OFFSET)
    grades, probs = zip(*t.grade_mix.items())
    cycles = np.empty(CYCLE_SAMPLE_HEATS)
    for i in range(CYCLE_SAMPLE_HEATS):
        tonnes = float(rng.uniform(*t.tonnes_tapped_range))
        grade = str(rng.choice(grades, p=probs))
        hold = max(1, int(round(min(t.hold_max_min, rng.lognormal(np.log(t.hold_median_min_after), t.hold_sigma)))))
        energy = tonnes * t.melt_kwh_per_t[grade] * (1 + rng.uniform(*t.lid_open_penalty_range))
        energy += tonnes * THERMAL_LOSS_AFTER_KWH_PER_T
        power = rng.uniform(*t.melt_kw_range)
        ramp_n = int(rng.integers(*RAMP_MIN_RANGE))
        melt, holding = melt_hold_profile(rng, energy, power, ramp_n, hold, cfg)
        tap = int(rng.integers(t.tap_off_min_range[0], t.tap_off_min_range[1] + 1))
        cycles[i] = len(melt) + len(holding) + tap
    return cycles


_CYCLE_CACHE: dict = {}


def _cycle_minutes(cfg: PlantConfig, quantile: float) -> float:
    # The sample depends only on the twin physics; configs hold dicts, so key by repr.
    key = (repr(cfg.twin), quantile)
    if key not in _CYCLE_CACHE:
        if len(_CYCLE_CACHE) > 64:
            _CYCLE_CACHE.clear()
        _CYCLE_CACHE[key] = float(np.quantile(_sample_cycles(cfg), quantile))
    return _CYCLE_CACHE[key]


def heat_cycle(cfg: PlantConfig = DEFAULT, slot_minutes: int | None = None,
               kwh_per_heat: float | None = None, quantile: float | None = None,
               cycle_minutes: float | None = None, rounding: str | None = None) -> HeatCycle:
    """Planning heat cycle and its per-slot furnace power profile.

    Nominal cycle: the quantile (p75) of the sampled cycle rounded UP to whole
    slots (``SchedulerParams.cycle_rounding``; "nearest" only for sensitivity),
    or ``cycle_minutes`` / ``planning_cycle_min`` when fixed explicitly. The tap
    takes round(mean tap minutes / slot) slots (at least one) at 0 kW. Of the
    remaining slots, the fewest melt slots at the mean melt kW that, with the
    rest holding at the mean hold kW, deliver ``kwh_per_heat`` (default:
    after-practice SEC x tonnes/heat); the last melt slot carries the remainder,
    so profile energy equals ``kwh_per_heat`` exactly at any slot size. If even
    an all-melt profile cannot deliver the energy, slots are added.
    """
    slot = cfg.scheduler.slot_minutes if slot_minutes is None else int(slot_minutes)
    q = cfg.scheduler.cycle_quantile if quantile is None else float(quantile)
    if slot <= 0 or not 0 < q < 1:
        raise ValueError("slot_minutes must be positive and quantile in (0, 1)")
    energy = (cfg.urjalens.furnace_sec_kwh_per_t * cfg.plant.tonnes_per_heat
              if kwh_per_heat is None else float(kwh_per_heat))
    if energy <= 0:
        raise ValueError("kwh_per_heat must be positive")
    sampled = _cycle_minutes(cfg, q)
    fixed = cycle_minutes if cycle_minutes is not None else cfg.scheduler.planning_cycle_min
    policy = "fixed" if fixed is not None else (rounding or cfg.scheduler.cycle_rounding)
    if policy not in ("up", "nearest", "fixed"):
        raise ValueError("rounding must be 'up' or 'nearest'")
    target = float(fixed) if fixed is not None else sampled
    if not target > 0:
        raise ValueError("cycle minutes must be positive")
    slots = ceil(target / slot - 1e-9) if policy in ("up", "fixed") else max(1, int(round(target / slot)))
    melt_kw = float(np.mean(cfg.twin.melt_kw_range))
    hold_kw = float(np.mean(cfg.twin.hold_kw_range))
    slot_h = slot / 60
    tap_slots = max(1, int(round(float(np.mean(cfg.twin.tap_off_min_range)) / slot)))
    while True:
        body = slots - tap_slots
        if body >= 1 and body * melt_kw * slot_h >= energy - 1e-9:
            break
        slots += 1
    # Fewest melt slots m with m x melt + (body - m) x hold >= energy.
    melt_slots = max(1, ceil((energy - body * hold_kw * slot_h) / ((melt_kw - hold_kw) * slot_h) - 1e-9))
    melt_slots = min(melt_slots, body)
    hold_slots = body - melt_slots
    melt_energy = energy - hold_kw * slot_h * hold_slots
    if melt_energy <= 0:
        raise ValueError("Heat energy is too small for the hold profile")
    full = min(melt_slots, int(melt_energy // (melt_kw * slot_h) + 1e-12))
    rest = melt_energy - full * melt_kw * slot_h
    profile = [melt_kw] * full + ([rest / slot_h] if rest > 1e-9 else [])
    profile += [hold_kw] * hold_slots
    profile += [0.0] * (slots - len(profile))
    if fixed is not None:
        rule = f"fixed planning cycle {target:g} min = {slots} x {slot} min"
    else:
        rule = (f"p{q * 100:.0f} {sampled:.1f} min rounded {'up' if policy == 'up' else 'to nearest'} to "
                f"{slots} x {slot} min = {slots * slot} min")
    basis = (f"p{q * 100:.0f} of {CYCLE_SAMPLE_HEATS} seeded after-practice heats from the twin physics "
             f"(melt {cfg.twin.melt_kw_range[0]:g}-{cfg.twin.melt_kw_range[1]:g} kW with charging/sampling pauses, "
             f"hold median {cfg.twin.hold_median_min_after:g} min, tap {cfg.twin.tap_off_min_range[0]}-"
             f"{cfg.twin.tap_off_min_range[1]} min): {sampled:.0f} min; planning cycle {rule}. "
             f"Melt slots at {melt_kw:g} kW, hold at {hold_kw:g} kW, tap at 0 kW; profile energy {energy:.1f} kWh/heat "
             f"(keeps total heat energy by adjusting melt slots, so it approximates the ToD price).")
    used_melt = full + (1 if rest > 1e-9 else 0)
    return HeatCycle(slots * slot, slots, slot, q, sampled, melt_kw, hold_kw, energy,
                     tuple(float(v) for v in profile), used_melt, hold_slots,
                     slots - used_melt - hold_slots, basis, policy, rule)
