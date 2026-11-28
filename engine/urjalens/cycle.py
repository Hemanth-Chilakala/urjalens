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

import numpy as np
from scipy.signal import lfilter

from .config import DEFAULT, PlantConfig

# Assumptions shared with the twin: ramp duration and unmodelled losses.
RAMP_MIN_RANGE = (2, 3)
THERMAL_LOSS_BASE_KWH_PER_T = 22.0
THERMAL_LOSS_AFTER_KWH_PER_T = 8.0
# Assumption: sample size and seed offset for the planning-cycle statistic.
CYCLE_SAMPLE_HEATS = 600
CYCLE_SEED_OFFSET = 7919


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
    profile_kw: tuple            # per-slot kW: melt slots, hold slot(s), 0 for the tap slot
    melt_slots: int
    hold_slots: int
    tap_slots: int
    basis: str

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
               kwh_per_heat: float | None = None, quantile: float | None = None) -> HeatCycle:
    """Planning heat cycle and its per-slot furnace power profile.

    Slots = the quantile cycle rounded to the nearest slot. The last slot is the
    tap (0 kW); the slot before it holds at the mean hold kW; earlier slots melt
    at the mean melt kW, the last melt slot carrying the remainder so the profile
    delivers exactly ``kwh_per_heat`` (default: after-practice SEC x tonnes/heat).
    """
    slot = cfg.scheduler.slot_minutes if slot_minutes is None else int(slot_minutes)
    q = cfg.scheduler.cycle_quantile if quantile is None else float(quantile)
    if slot <= 0 or not 0 < q < 1:
        raise ValueError("slot_minutes must be positive and quantile in (0, 1)")
    energy = (cfg.urjalens.furnace_sec_kwh_per_t * cfg.plant.tonnes_per_heat
              if kwh_per_heat is None else float(kwh_per_heat))
    if energy <= 0:
        raise ValueError("kwh_per_heat must be positive")
    minutes = _cycle_minutes(cfg, q)
    melt_kw = float(np.mean(cfg.twin.melt_kw_range))
    hold_kw = float(np.mean(cfg.twin.hold_kw_range))
    slot_h = slot / 60
    tap_slots, hold_slots = 1, 1
    melt_energy = energy - hold_kw * slot_h * hold_slots
    melt_slots = max(1, ceil(melt_energy / (melt_kw * slot_h) - 1e-9))
    slots = max(int(round(minutes / slot)), melt_slots + hold_slots + tap_slots)
    hold_slots = slots - melt_slots - tap_slots
    melt_energy = energy - hold_kw * slot_h * hold_slots
    if melt_energy <= 0:
        raise ValueError("Heat energy is too small for the hold profile")
    melt_slots = max(1, ceil(melt_energy / (melt_kw * slot_h) - 1e-9))
    if melt_slots + hold_slots + tap_slots > slots:
        hold_slots = max(0, slots - melt_slots - tap_slots)
        melt_energy = energy - hold_kw * slot_h * hold_slots
    full = int(melt_energy // (melt_kw * slot_h))
    rest = melt_energy - full * melt_kw * slot_h
    profile = [melt_kw] * full + ([rest / slot_h] if rest > 1e-9 else [])
    profile += [hold_kw] * hold_slots
    profile += [0.0] * (slots - len(profile))
    basis = (f"p{q * 100:.0f} of {CYCLE_SAMPLE_HEATS} seeded after-practice heats from the twin physics "
             f"(melt {cfg.twin.melt_kw_range[0]:g}-{cfg.twin.melt_kw_range[1]:g} kW with charging/sampling pauses, "
             f"hold median {cfg.twin.hold_median_min_after:g} min, tap {cfg.twin.tap_off_min_range[0]}-"
             f"{cfg.twin.tap_off_min_range[1]} min): {minutes:.0f} min, rounded to {slots} x {slot} min slots. "
             f"Melt slots at {melt_kw:g} kW, hold at {hold_kw:g} kW, tap at 0 kW; profile energy {energy:.1f} kWh/heat.")
    used_melt = full + (1 if rest > 1e-9 else 0)
    return HeatCycle(slots * slot, slots, slot, q, minutes, melt_kw, hold_kw, energy,
                     tuple(float(v) for v in profile), used_melt, hold_slots,
                     slots - used_melt - hold_slots, basis)
