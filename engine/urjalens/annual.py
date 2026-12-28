"""Deterministic annual model on representative days; all outputs are modelled, not metered.

Profiles are billed on the 15-minute DISCOM grid. The Round-1 reproduction
(``annual_plan="dp_hourly"``) keeps the Round-1 method bit-for-bit: hourly DP
starts, rated-power furnace blocks and a cooling after-run cut at midnight.
Other scenarios (the TN default, ``"milp_cycle"``) place heats with the live MILP
scheduler and price the scheduler's own slot-resolution furnace profile at the
exact starts, averaged into 15-minute blocks (energy preserving, no flooring of
starts). The cooling window is generated under each plan and its after-run wraps
past midnight into the next day.
"""

from __future__ import annotations

import hashlib
from collections import OrderedDict
from dataclasses import replace
from datetime import date, datetime
from typing import Callable, Sequence

import numpy as np

from .config import DEFAULT, PlantConfig, Practices, round1_config
from .dp import schedule_heats_dp
from .tariff import demand_charge_rs, tod_band, tod_multiplier

# Round-1 reporting cases, absent from the config contract. Not plant defaults.
ROUND1_TOD_SENSITIVITY = ((0.95, 1.10), (0.90, 1.20), (0.80, 1.20))
STEPS_PER_HOUR = 4
STEPS = 24 * STEPS_PER_HOUR
# Keys of the Round-1 results.json evaluation blocks (the reproduction contract).
ROUND1_KEYS = ("annual_kwh", "annual_kvah", "energy_cost_rs", "demand_cost_rs", "total_cost_rs",
               "max_demand_kva", "peak_window_kwh_share", "sec_site_kwh_per_t_good", "scope1_t",
               "scope2_t", "co2_t_per_t_good", "good_castings_t", "kwh_by_load")
# Assumption (Round-1 method): an average cluster foundry uses about 2 GWh/yr.
SCALE_AVG_PLANT_GWH = 2.0
SCALE_PLANTS = 1000
SCALE_LABEL = "1,000 similar hypothetical adopters"
MINUTES = 24 * 60
# The representative next production day used to solve annual-model plans.
PLAN_DAY = date(2026, 11, 30)
# Monte Carlo buckets for plan reuse (canonical solver inputs): SEC to 5 kWh/t,
# band multipliers to 0.05. ``uncertainty.bucket_check`` reports the effect.
MC_SEC_BUCKET = 5.0
MC_MULTIPLIER_BUCKET = 0.05
PLAN_CACHE_MAX = 256


def _milp_mode(cfg: PlantConfig) -> bool:
    return cfg.scheduler.annual_plan != "dp_hourly"


def cycle_furnace_minutes(heat_hours: Sequence[float], sec: float, cfg: PlantConfig = DEFAULT) -> np.ndarray:
    """Minute furnace kW: the scheduler's slot profile placed at each exact start."""
    from .cycle import heat_cycle
    if sec <= 0:
        raise ValueError("Furnace SEC must be positive")
    hc = heat_cycle(cfg, cfg.scheduler.slot_minutes, sec * cfg.plant.tonnes_per_heat)
    profile = np.repeat(np.asarray(hc.profile_kw, dtype=float), hc.slot_minutes)
    out = np.zeros(MINUTES)
    for hour in heat_hours:
        start = int(round(float(hour) * 60))
        if start < 0:
            raise ValueError("Heat starts must be inside the day")
        if start + len(profile) > MINUTES:
            raise ValueError("Heat energy extends beyond the day")
        out[start:start + len(profile)] += profile
    return out


def to_blocks(minute_kw: np.ndarray) -> np.ndarray:
    """Average minute kW into the 96 DISCOM 15-minute blocks (energy preserving)."""
    return np.asarray(minute_kw, dtype=float).reshape(STEPS, MINUTES // STEPS).mean(axis=1)


def hourly_block(kw: float, start: float, end: float) -> np.ndarray:
    """A half-open constant-power block on the Round-1 15-minute grid."""
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    return np.where((hours >= start) & (hours < end), kw, 0.0)


def furnace_profile(heat_hours: Sequence[int], sec: float,
                    cfg: PlantConfig = DEFAULT) -> np.ndarray:
    """Deliver each heat's kWh, sequentially on the Round-1 single PS."""
    p = np.zeros(STEPS)
    cursor = 0
    if sec <= 0 or cfg.plant.furnace_power_kw <= 0:
        raise ValueError("Furnace SEC and rated power must be positive")
    for hour in sorted(heat_hours):
        remaining = sec * cfg.plant.tonnes_per_heat
        slot = max(int(hour * STEPS_PER_HOUR), cursor)
        if slot < 0:
            raise ValueError("Heat starts must be inside the day")
        while remaining > 1e-9:
            if slot >= STEPS:
                raise ValueError("Heat energy extends beyond the day")
            kw = min(cfg.plant.furnace_power_kw, remaining * STEPS_PER_HOUR)
            p[slot] += kw
            remaining -= kw / STEPS_PER_HOUR
            slot += 1
        cursor = slot
    return p


def build_day(practices: Practices, heat_hours: Sequence[int],
              cfg: PlantConfig = DEFAULT, production: bool = True) -> dict[str, np.ndarray]:
    """Load profiles for a representative production or non-production day."""
    loads = {}
    plant, fixed = cfg.plant, cfg.loads
    milp = _milp_mode(cfg)
    furnace_min = None
    if production:
        if milp:
            furnace_min = cycle_furnace_minutes(heat_hours, practices.furnace_sec_kwh_per_t, cfg)
            loads["induction_furnace"] = to_blocks(furnace_min)
        else:
            loads["induction_furnace"] = furnace_profile(heat_hours, practices.furnace_sec_kwh_per_t, cfg)
        for name, (kw, start, end) in fixed.fixed.items():
            loads[name] = hourly_block(kw, start, end)
    leak = practices.compressor_leak_share
    if not 0 <= leak < 1:
        raise ValueError("Compressor leak share must lie in [0, 1)")
    leak_kw = fixed.compressor_prod_air_kw * leak / (1 - leak)
    comp = np.zeros(STEPS)
    if production:
        comp += hourly_block(fixed.compressor_prod_air_kw + leak_kw,
                             plant.shift_start_hour, plant.shift_end_hour)
    if practices.compressor_left_on_24h:
        comp[comp == 0] = leak_kw + fixed.compressor_unload_kw
    loads["compressors"] = comp
    cool = np.zeros(STEPS)
    if practices.cooling_runs_24h:
        cool[:] = practices.cooling_kw
    elif production and milp:
        # Minute window from first furnace power to power-off + after-run, under
        # this plan. The after-run wraps past midnight into the next day's early
        # hours (same night band whether that day produces or not), never cut.
        on = np.flatnonzero(furnace_min > 0)
        if len(on):
            minute = np.zeros(MINUTES)
            end = int(on[-1] + 1 + round(practices.cooling_after_run_h * 60))
            minute[np.arange(on[0], max(end, on[0] + 1)) % MINUTES] = practices.cooling_kw
            cool = to_blocks(minute)
    elif production:
        # Round-1 method: block window, after-run cut at midnight (reproduction only).
        occupied = np.flatnonzero(loads["induction_furnace"] > 0)
        if len(occupied):
            end = min(STEPS, int(occupied[-1] + 1 + practices.cooling_after_run_h * STEPS_PER_HOUR))
            cool[occupied[0]:end] = practices.cooling_kw
    loads["cooling_water"] = cool
    night = np.full(STEPS, float(practices.night_lighting_kw))
    if production:
        night[(np.arange(STEPS) >= plant.shift_start_hour * STEPS_PER_HOUR)
              & (np.arange(STEPS) < plant.shift_end_hour * STEPS_PER_HOUR)] = 0
    loads["standby_lighting"] = night
    return loads


def bill_from_profiles(prod_kw: np.ndarray, idle_kw: np.ndarray, pf: float, cfg: PlantConfig) -> dict:
    """Annual bill for representative production and idle day profiles.

    Energy is billed per kWh or kVAh (kWh / PF) at band multipliers; demand on
    max(recorded MD, floor x contract demand) every month; the PF penalty applies
    when PF is below the tariff threshold. The kVAh branch keeps the Round-1
    operation order so the Round-1 figures reproduce bit-for-bit.
    """
    plant, tar = cfg.plant, cfg.tariff
    nd, ni = plant.production_days_per_year, plant.non_production_days_per_year
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    tod = np.array([tod_multiplier(h, tar) for h in hours])
    weighted = ((prod_kw * tod).sum() / STEPS_PER_HOUR * nd + (idle_kw * tod).sum() / STEPS_PER_HOUR * ni)
    if tar.billing_unit == "kVAh":
        energy_cost = weighted / pf * tar.energy_rs_per_unit
    else:
        energy_cost = weighted * tar.energy_rs_per_unit
    penalty = tar.pf_penalty_rs(float(energy_cost), pf)
    md = float(prod_kw.max() / pf)
    floor_cd = plant.contract_demand_kva if tar.demand_floor_share > 0 else None
    demand_cost = demand_charge_rs({month: md for month in range(12)}, tar, floor_cd)
    total = float(energy_cost + demand_cost) + penalty if penalty else float(energy_cost + demand_cost)
    return {"energy_cost_rs": float(energy_cost), "demand_cost_rs": demand_cost, "pf_penalty_rs": penalty,
            "total_cost_rs": total, "max_demand_kva": md, "billable_kva": tar.billable_kva(md, floor_cd)}


def evaluate(practices: Practices, heat_hours: Sequence[int], cfg: PlantConfig = DEFAULT) -> dict:
    """Annual kWh, bill (kWh or kVAh), demand, SEC and carbon from representative days."""
    plant, tar, pf = cfg.plant, cfg.tariff, practices.power_factor
    if not 0 < pf <= 1:
        raise ValueError("Power factor must lie in (0, 1]")
    prod = build_day(practices, heat_hours, cfg)
    idle = build_day(practices, heat_hours, cfg, production=False)
    prod_kw, idle_kw = sum(prod.values()), sum(idle.values())
    nd, ni = plant.production_days_per_year, plant.non_production_days_per_year
    annual_kwh = prod_kw.sum() / STEPS_PER_HOUR * nd + idle_kw.sum() / STEPS_PER_HOUR * ni
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    bill = bill_from_profiles(prod_kw, idle_kw, pf, cfg)
    peak = np.array([tod_band(h, tar) == "peak" for h in hours])
    good_t = plant.heats_per_day * plant.tonnes_per_heat * nd * plant.casting_yield
    scope2 = annual_kwh / 1000 * cfg.carbon.grid_ef_t_per_mwh
    scope1 = cfg.carbon.lpg_ladle_preheat_t_co2_per_day * nd
    return {
        "annual_kwh": float(annual_kwh), "annual_kvah": float(annual_kwh / pf),
        "energy_cost_rs": bill["energy_cost_rs"], "demand_cost_rs": bill["demand_cost_rs"],
        "total_cost_rs": bill["total_cost_rs"], "max_demand_kva": bill["max_demand_kva"],
        "peak_window_kwh_share": float(prod_kw[peak].sum() / prod_kw.sum()),
        "sec_site_kwh_per_t_good": float(annual_kwh / good_t),
        "scope1_t": scope1, "scope2_t": float(scope2),
        "co2_t_per_t_good": float((scope1 + scope2) / good_t), "good_castings_t": good_t,
        "kwh_by_load": {k: round(v.sum() / STEPS_PER_HOUR * nd
                                + idle.get(k, np.zeros(STEPS)).sum() / STEPS_PER_HOUR * ni)
                        for k, v in prod.items()},
        "pf_penalty_rs": bill["pf_penalty_rs"], "billable_kva": bill["billable_kva"],
        "_profile_prod": prod_kw, "_profile_idle": idle_kw,
    }


_PLAN_CACHE: OrderedDict = OrderedDict()
PLAN_CACHE_STATS = {"hits": 0, "solves": 0}


def _canonical(cfg: PlantConfig, practices: Practices, bucket: bool) -> tuple[PlantConfig, Practices]:
    """Canonical solver inputs: exact, or Monte Carlo buckets.

    Buckets: SEC to 5 kWh/t and band multipliers to 0.05, with the modal
    after-practice static base load and PF (they enter the plan only through the
    contract-demand constraint). The draw is still priced at its exact values.
    """
    if not bucket:
        return cfg, practices
    sec = round(practices.furnace_sec_kwh_per_t / MC_SEC_BUCKET) * MC_SEC_BUCKET
    step = MC_MULTIPLIER_BUCKET
    bands = tuple((n, a, b, round(round(m / step) * step, 10)) for n, a, b, m in cfg.tariff.bands)
    return (replace(cfg, tariff=replace(cfg.tariff, bands=bands)),
            replace(cfg.urjalens, furnace_sec_kwh_per_t=float(sec)))


# Cheap memo for Monte Carlo draws: (SEC bucket, bucketed bands) -> fingerprint,
# valid only while the config's other parts are the very same objects.
_BUCKET_MEMO: OrderedDict = OrderedDict()


def _bucket_fingerprint(cfg: PlantConfig, practices: Practices):
    sec = round(practices.furnace_sec_kwh_per_t / MC_SEC_BUCKET) * MC_SEC_BUCKET
    step = MC_MULTIPLIER_BUCKET
    key = (sec, tuple((n, a, b, round(round(m / step) * step, 10)) for n, a, b, m in cfg.tariff.bands),
           cfg.tariff.billing_unit, cfg.tariff.energy_rs_per_unit)
    parts = (cfg.plant, cfg.scheduler, cfg.urjalens, cfg.loads, cfg.twin, cfg.baseline)
    hit = _BUCKET_MEMO.get(key)
    if hit is not None and all(a is b for a, b in zip(hit[0], parts)):
        return hit[1]
    return None, (key, parts)


def solver_fingerprint(inp) -> str:
    """SHA-256 over every solver input that can change a plan (scalars and arrays)."""
    def arr(value):
        return None if value is None else np.asarray(value, dtype=float).round(9).tobytes().hex()
    t = inp.tariff
    parts = (str(inp.day), inp.slot_minutes, inp.horizon_start_hour, inp.horizon_end_hour, inp.n_heats,
             inp.heat_slots, round(float(inp.furnace_kw), 9), inp.power_supplies, t.billing_unit,
             t.energy_rs_per_unit, tuple(t.bands), round(float(inp.power_factor), 12), arr(inp.base_load_kw),
             arr(inp.pv_kw), inp.contract_demand_kva, inp.mould_stock0, round(float(inp.mould_rate_per_slot), 12),
             inp.buffer_max, None if inp.baseline_starts is None else tuple(str(s) for s in inp.baseline_starts),
             arr(inp.profile_kw), tuple(inp.preferred_hours or ()), inp.tz)
    return hashlib.sha256(repr(parts).encode()).hexdigest()


def _milp_plans(cfg: PlantConfig, practices: Practices, *, reference: bool = True, bucket: bool = False) -> dict:
    """Reference and optimised start hours from the live scheduler (bounded LRU cache).

    Inputs are built from the practices being priced (SEC, static base load, PF).
    The cache key is a fingerprint of the full solver inputs, including the
    constraint arrays; only feasible results are stored. ``bucket=True`` solves
    canonical Monte Carlo inputs (SEC to 5 kWh/t, multipliers to 0.05);
    ``reference=False`` skips the reference solve (the optimised plan is the
    same MILP either way).
    """
    from .scheduler import inputs_from_config, optimise   # scheduler imports this module

    memo = None
    if bucket and not reference:
        found = _bucket_fingerprint(cfg, practices)
        if not isinstance(found, tuple):
            for key in ((found, False), (found, True)):
                if key in _PLAN_CACHE:
                    _PLAN_CACHE.move_to_end(key)
                    PLAN_CACHE_STATS["hits"] += 1
                    return dict(_PLAN_CACHE[key])
        else:
            memo = found[1]
    ccfg, cpractices = _canonical(cfg, practices, bucket)
    inp = inputs_from_config(ccfg, PLAN_DAY, practices=cpractices)
    if not reference:
        inp.baseline_starts = []
    fingerprint = solver_fingerprint(replace(inp, baseline_starts=None))
    if memo is not None:
        _BUCKET_MEMO[memo[0]] = (memo[1], fingerprint)
        while len(_BUCKET_MEMO) > PLAN_CACHE_MAX:
            _BUCKET_MEMO.popitem(last=False)
    for key in ((fingerprint, True),) if reference else ((fingerprint, False), (fingerprint, True)):
        if key in _PLAN_CACHE:
            _PLAN_CACHE.move_to_end(key)
            PLAN_CACHE_STATS["hits"] += 1
            return dict(_PLAN_CACHE[key])
    result = optimise(inp)
    PLAN_CACHE_STATS["solves"] += 1
    n = cfg.plant.heats_per_day
    if result.status not in ("optimal", "time_limit") or len(result.starts) != n or (
            reference and (not result.reference_feasible or len(result.baseline_starts) != n)):
        raise ValueError(f"Annual-model schedule unavailable ({result.status}); infeasible plans are not cached")

    def hours(starts):
        return sorted(round(datetime.fromisoformat(x).hour + datetime.fromisoformat(x).minute / 60, 4) for x in starts)
    plans = {"reference": hours(result.baseline_starts) if reference else None, "optimised": hours(result.starts),
             "saving_rs_day": float(result.saving_rs) if reference else None, "fingerprint": fingerprint,
             "bucketed": bucket, "status": result.status}
    _PLAN_CACHE[(fingerprint, reference)] = plans
    while len(_PLAN_CACHE) > PLAN_CACHE_MAX:
        _PLAN_CACHE.popitem(last=False)
    return dict(plans)


def tod_step_practices(cfg: PlantConfig, after: Practices | None = None) -> Practices:
    """Practices in force at the ToD-scheduling step (measures before it applied)."""
    after = cfg.urjalens if after is None else after
    practices = cfg.baseline
    for name, apply in measures(cfg, after):
        if name.startswith("ToD"):
            break
        practices, _ = apply(practices, [])
    return practices


def baseline_heat_hours(cfg: PlantConfig) -> list[float]:
    """Before-UrjaLens heat start hours for the annual model.

    Round-1 ("dp_hourly"): the configured hours. Otherwise the scheduler's
    tariff-blind feasible reference plan nearest those hours, solved on the same
    inputs as the optimised plan (the ToD-step practices, so furnace SEC and
    operating rules are held fixed and the ToD measure isolates placement).
    """
    if not _milp_mode(cfg):
        return list(cfg.loads.baseline_heat_start_hours)
    return list(_milp_plans(cfg, tod_step_practices(cfg))["reference"])


def _heat_hours(cfg: PlantConfig, practices: Practices, bucket: bool = False) -> list:
    if _milp_mode(cfg):
        return list(_milp_plans(cfg, practices, reference=False, bucket=bucket)["optimised"])
    return schedule_heats_dp(
        cfg.plant.heats_per_day,
        lambda h: practices.furnace_sec_kwh_per_t * cfg.plant.tonnes_per_heat * tod_multiplier(h, cfg.tariff),
        cfg.scheduler.moulds_initial_stock_heats, cfg.scheduler.mould_buffer_max_heats,
        cfg.plant.shift_start_hour, cfg.plant.shift_end_hour)


def measures(cfg: PlantConfig, after: Practices) -> list[tuple[str, Callable]]:
    """Six cumulative measures; callables map (Practices, hours) to a fresh pair."""
    def change(**kwargs):
        return lambda practices, hours: (replace(practices, **kwargs), list(hours))

    return [
        ("Switch off idle loads after shift", change(compressor_left_on_24h=after.compressor_left_on_24h,
                                                     night_lighting_kw=after.night_lighting_kw)),
        ("Compressed-air leak index + repair", change(compressor_leak_share=after.compressor_leak_share)),
        ("Cooling-pump interlock + VFD", change(cooling_runs_24h=after.cooling_runs_24h,
                                               cooling_kw=after.cooling_kw,
                                               cooling_after_run_h=after.cooling_after_run_h)),
        ("Furnace holding-time & lid alerts", change(furnace_sec_kwh_per_t=after.furnace_sec_kwh_per_t)),
        ("ToD-aware heat scheduling", lambda practices, hours: (practices, _heat_hours(cfg, practices))),
        ("Power-factor (APFC) tuning", change(power_factor=after.power_factor)),
    ]


MEASURE_META = {
    "Switch off idle loads after shift": ("idle_switch_off", "Switch off idle loads"),
    "Compressed-air leak index + repair": ("air_leaks", "Fix compressed-air leaks"),
    "Cooling-pump interlock + VFD": ("cooling_interlock", "Cooling-pump interlock and VFD"),
    "Furnace holding-time & lid alerts": ("furnace_holding_lid", "Shorter holds and lid repair (no extra empty wait)"),
    "ToD-aware heat scheduling": ("tod_scheduling", "ToD-aware heat scheduling"),
    "Power-factor (APFC) tuning": ("apfc_pf", "Power-factor tuning (APFC)"),
}


def measure_basis(name: str, cfg: PlantConfig, after: Practices, physics: dict) -> str:
    """One-sentence physical basis for each annual-model measure line."""
    b, f, p, t = cfg.baseline, cfg.loads, cfg.plant, cfg.tariff
    b_leak = f.compressor_prod_air_kw * b.compressor_leak_share / (1 - b.compressor_leak_share)
    a_leak = f.compressor_prod_air_kw * after.compressor_leak_share / (1 - after.compressor_leak_share)
    shift_h = p.shift_end_hour - p.shift_start_hour
    share = round((b.furnace_sec_kwh_per_t - after.furnace_sec_kwh_per_t) / physics["total_reduction_kwh_per_t_liquid"], 2)
    peaks = [(lo, hi, m) for band, lo, hi, m in t.bands if band == "peak"]
    peak_text = (f"+{max(m for *_, m in peaks) - 1:.0%}, " + " and ".join(f"{lo:02g}-{hi:02g}" for lo, hi, _ in peaks)
                 if peaks else "none on this tariff")
    if name == "Switch off idle loads after shift":
        return (
            f"Stops the compressor idling at {b_leak + f.compressor_unload_kw:.1f} kW overnight and on "
            f"{p.non_production_days_per_year} idle days and cuts off-shift lighting from {b.night_lighting_kw:g} "
            f"to {after.night_lighting_kw:g} kW."
        )
    if name == "Compressed-air leak index + repair":
        return (
            f"Repairing the leaks an inspection finds cuts leakage from an assumed {b.compressor_leak_share:.0%} to "
            f"{after.compressor_leak_share:.0%} of compressor load ({b_leak:.1f} to {a_leak:.1f} kW over {shift_h} h x "
            f"{p.production_days_per_year} production days); the alert only asks for the inspection and saves nothing itself."
        )
    if name == "Cooling-pump interlock + VFD":
        return (
            f"Replaces continuous 24 h cooling at {b.cooling_kw:g} kW with a {after.cooling_kw:g} kW VFD running "
            f"from first heat to {after.cooling_after_run_h:g} h after power-off on production days only."
        )
    if name == "Furnace holding-time & lid alerts":
        return (
            f"{'' if share == 1 else f'{share:.0%} of the derived cut: '}gross shorter-hold scenario with no extra "
            f"empty wait (no extra standby or lining loss): {physics['avoided_hold_min_per_heat']:.2f} fewer hold min/heat x "
            f"{physics['hold_kw_mean']:.0f} kW ({physics['avoided_hold_kwh_per_heat']:.2f} kWh/heat) plus "
            f"closed-lid turnaround loss ({physics['lid_turnaround_kwh_per_heat']:.2f} kWh/heat), x "
            f"{physics['heats_per_year']:,} heats/yr (GPG 50 and Otto Junker; no melt-phase lid saving claimed). "
            f"The slot shape keeps total heat energy but approximates the ToD price."
        )
    if name == "ToD-aware heat scheduling":
        return (
            f"Moves heats out of peak tariff hours ({peak_text}) under mould, buffer and demand limits "
            "using the live MILP scheduler, including the cooling window that shifts with the plan."
        )
    if name == "Power-factor (APFC) tuning":
        if t.billing_unit == "kWh" and t.pf_penalty_below is not None:
            return (
                f"Raises PF from {b.power_factor:.3f} to {after.power_factor:.3f}, which saves Rs 0 on the kWh bill "
                f"while PF stays at or above {t.pf_penalty_below:.2f} (still lowers kVA and losses)."
            )
        return f"Raises PF from {b.power_factor:.3f} to {after.power_factor:.3f}, lowering billed kVAh and demand."
    return "Incremental change in the annual representative-day model."


def measure_parts(name: str, cfg: PlantConfig, after: Practices, physics: dict, kwh_saved: float) -> list[dict]:
    """The kWh parts of one annual line; they add up to ``kwh_saved``."""
    b, f, p = cfg.baseline, cfg.loads, cfg.plant
    nd, ni = p.production_days_per_year, p.non_production_days_per_year
    shift_h = p.shift_end_hour - p.shift_start_hour
    b_leak = f.compressor_prod_air_kw * b.compressor_leak_share / (1 - b.compressor_leak_share)
    rows: list[tuple[str, str, float]] = []
    if name.startswith("Switch off idle"):
        off_h = (24 - shift_h) * nd + 24 * ni
        lights = (b.night_lighting_kw - after.night_lighting_kw) * off_h
        rows = [("Compressor off outside the shift", f"{b_leak + f.compressor_unload_kw:.1f} kW x {off_h:,} h", kwh_saved - lights),
                ("Off-shift lighting", f"{b.night_lighting_kw - after.night_lighting_kw:g} kW x {off_h:,} h", lights)]
    elif name.startswith("Compressed-air"):
        rows = [("Less leakage during the shift, after repair", f"{kwh_saved / (shift_h * nd):.1f} kW x {shift_h * nd:,} h", kwh_saved)]
    elif name.startswith("Cooling-pump"):
        hours = (b.cooling_kw * 24 * (nd + ni) - kwh_saved) / after.cooling_kw
        slower = (b.cooling_kw - after.cooling_kw) * hours
        rows = [("Pumps off when the furnace has cooled", f"{b.cooling_kw:g} kW x {24 * (nd + ni) - hours:,.0f} h", kwh_saved - slower),
                ("Slower pumps while they run", f"{b.cooling_kw - after.cooling_kw:g} kW x {hours:,.0f} h", slower)]
    elif name.startswith("Furnace"):
        share = round((b.furnace_sec_kwh_per_t - after.furnace_sec_kwh_per_t) / physics["total_reduction_kwh_per_t_liquid"], 2)
        hold, lid = share * physics["avoided_hold_kwh_per_yr"], share * physics["lid_turnaround_kwh_per_yr"]
        heats = physics["heats_per_year"]
        rows = [("Shorter holds (no extra empty wait)", f"{share * physics['avoided_hold_kwh_per_heat']:.2f} kWh x {heats:,} heats", hold),
                ("Lid shut between heats", f"{share * physics['lid_turnaround_kwh_per_heat']:.2f} kWh x {heats:,} heats", lid),
                ("Rounding (kWh/t used to one decimal)", "", kwh_saved - hold - lid)]
    elif name.startswith("ToD"):
        rows = [("Shorter cooling window under the new plan", f"{after.cooling_kw:g} kW; the rest of this line is price, not energy", kwh_saved)]
    else:
        rows = [("Energy", "Power factor changes kVA, not kWh", kwh_saved)]
    return [{"label": label, "how": how, "kwh": float(kwh)} for label, how, kwh in rows]


def largest_measure(steps: list[dict], bill_saved_rs: float | None = None) -> dict | None:
    """Return the annual measure with the largest rupee saving."""
    if not steps:
        return None
    top = max(steps, key=lambda s: float(s.get("rs_saved") or 0.0))
    rs = float(top.get("rs_saved") or 0.0)
    key, label = MEASURE_META.get(top["measure"], (top["measure"].lower().replace(" ", "_"), top["measure"]))
    return {
        "key": top.get("key", key),
        "measure": top["measure"],
        "label": top.get("label", label),
        "rs_saved": rs,
        "kwh_saved": float(top.get("kwh_saved") or 0.0),
        "share_of_bill_saved": (rs / bill_saved_rs) if bill_saved_rs else None,
        "basis": top.get("basis"),
        "provenance": "modelled",
    }


def run_scenario(cfg: PlantConfig, after: Practices, *, include_basis: bool = False) -> dict:
    """Apply measures in adoption order, crediting only incremental savings."""
    from .cycle import furnace_sec_physics
    practices, hours = cfg.baseline, baseline_heat_hours(cfg)
    baseline = previous = evaluate(practices, hours, cfg)
    physics = furnace_sec_physics(cfg) if include_basis else None
    steps = []
    for name, apply in measures(cfg, after):
        practices, hours = apply(practices, hours)
        result = evaluate(practices, hours, cfg)
        step = {"measure": name, "kwh_saved": previous["annual_kwh"] - result["annual_kwh"],
                "rs_saved": previous["total_cost_rs"] - result["total_cost_rs"],
                "t_co2_saved": previous["scope1_t"] + previous["scope2_t"]
                - (result["scope1_t"] + result["scope2_t"])}
        if include_basis and physics is not None:
            key, label = MEASURE_META.get(name, (name.lower().replace(" ", "_"), name))
            step["key"] = key
            step["label"] = label
            step["basis"] = measure_basis(name, cfg, after, physics)
            step["parts"] = measure_parts(name, cfg, after, physics, step["kwh_saved"])
            if name == "Furnace holding-time & lid alerts":
                step["breakdown"] = {
                    "avoided_hold_min_per_heat": physics["avoided_hold_min_per_heat"],
                    "hold_kw_mean": physics["hold_kw_mean"],
                    "avoided_hold_kwh_per_heat": physics["avoided_hold_kwh_per_heat"],
                    "avoided_hold_kwh_per_yr": physics["avoided_hold_kwh_per_yr"],
                    "lid_turnaround_kwh_per_heat": physics["lid_turnaround_kwh_per_heat"],
                    "lid_turnaround_kwh_per_yr": physics["lid_turnaround_kwh_per_yr"],
                    "total_kwh_per_heat": physics["total_reduction_kwh_per_heat"],
                    "total_kwh_per_t_liquid": physics["total_reduction_kwh_per_t_liquid"],
                    "heats_per_year": physics["heats_per_year"],
                    "sec_delta_used_kwh_per_t_liquid": float(cfg.baseline.furnace_sec_kwh_per_t - after.furnace_sec_kwh_per_t),
                }
        steps.append(step)
        previous = result
    return {"baseline": baseline, "final": previous, "steps": steps, "heat_hours": hours}


def _payback(capex: float, net: float) -> float:
    return capex / (net / 12) if net > 0 else float("inf")


def _summary(baseline: dict, final: dict, cfg: PlantConfig, legacy: bool = False) -> dict:
    """Savings and simple paybacks after SaaS.

    ``payback_months_all_capex`` is the headline all-in payback (kit + savings
    bundle + compliance items); ``payback_months_savings_bundle`` is the Full kit
    + savings bundle only. ``legacy=True`` keeps the Round-1 keys (with its
    kit-only payback) for the exact Round-1 reproduction.
    """
    c = cfg.commercials
    saving = baseline["total_cost_rs"] - final["total_cost_rs"]
    net = saving - c.saas_rs_per_month * 12
    out = {
        "kwh_saved": baseline["annual_kwh"] - final["annual_kwh"],
        "kwh_saved_pct": 1 - final["annual_kwh"] / baseline["annual_kwh"],
        "bill_saved_rs": saving, "bill_saved_pct": saving / baseline["total_cost_rs"],
        "t_co2_saved": baseline["scope1_t"] + baseline["scope2_t"] - (final["scope1_t"] + final["scope2_t"]),
        "net_saving_after_saas_rs": net,
        "payback_months_all_capex": _payback(c.kit_capex_rs + c.retrofit_capex_rs, net),
    }
    if legacy:
        out["payback_months_kit_only"] = _payback(c.kit_capex_rs, net)
        return out
    out["payback_months_savings_bundle"] = _payback(c.savings_capex_rs, net)
    out["payback_basis"] = {
        "all_in_rs": c.all_in_capex_rs, "savings_bundle_plus_full_kit_rs": c.savings_capex_rs,
        "headline": "meters, repairs and compliance equipment together (compliance items not credited to TN savings)",
        "label": c.non_schneider_label}
    return out


def scenario_results(cfg: PlantConfig = DEFAULT, legacy: bool = False) -> dict:
    """Base and conservative scenarios at ``cfg``'s tariff (the TN preset by default)."""
    scenario = run_scenario(cfg, cfg.urjalens, include_basis=not legacy)
    baseline, final = scenario["baseline"], scenario["final"]
    cons = run_scenario(cfg, cfg.conservative, include_basis=not legacy)
    conservative = _summary(baseline, cons["final"], cfg, legacy)
    conservative.pop("net_saving_after_saas_rs")
    conservative.pop("payback_months_kit_only", None)
    conservative.pop("payback_basis", None)
    conservative["bill_saved_pct"] = 1 - cons["final"]["total_cost_rs"] / baseline["total_cost_rs"]
    conservative["measures"] = cons["steps"]
    summary = _summary(baseline, final, cfg, legacy)
    out = {"baseline": {k: v for k, v in baseline.items() if not k.startswith("_")},
           "urjalens": {k: v for k, v in final.items() if not k.startswith("_")},
           "baseline_heat_hours": baseline_heat_hours(cfg),
           "optimised_heat_hours": scenario["heat_hours"], "measures": scenario["steps"],
           "summary": summary, "conservative": conservative}
    if not legacy:
        out["largest_measure"] = largest_measure(scenario["steps"], summary["bill_saved_rs"])
    return out


def round1_results(cfg: PlantConfig = DEFAULT) -> dict:
    """Round-1 results.json structure, excluding the duplicate assumptions block.

    Always evaluated on the Round-1 illustrative tariff, 0.72 t/MWh grid EF and
    Round-1 commercials (``config.round1_config``), whatever the live config is.
    """
    cfg = round1_config(cfg)
    result = scenario_results(cfg, legacy=True)
    for block in ("baseline", "urjalens"):
        result[block] = {k: result[block][k] for k in ROUND1_KEYS}
    sensitivity = []
    for solar, peak in ROUND1_TOD_SENSITIVITY:
        varied = cfg.with_tariff(solar_multiplier=solar, peak_multiplier=peak)
        s = run_scenario(varied, varied.urjalens)
        summary = _summary(s["baseline"], s["final"], varied)
        sensitivity.append({"solar_mult": solar, "peak_mult": peak,
                            "saving_rs": summary["bill_saved_rs"], "saving_pct": summary["bill_saved_pct"]})
    result["tod_sensitivity"] = sensitivity
    return result


def payback_scenarios(cfg: PlantConfig = DEFAULT, results: dict | None = None) -> dict:
    """Explicit payback sensitivity block for the TN annual model (base formula unchanged).

    Reports simple payback on both the all-in capex (Full kit + savings bundle +
    conditional compliance) and the savings-bundle-only capex (Full kit + savings
    bundle), for: (1) full adoption, (2) half the modelled gross saving, and
    (3) keeping the furnace SEC input unchanged at the baseline value.
    """
    from .cycle import furnace_sec_physics
    res = tn_results(cfg) if results is None else results
    physics = furnace_sec_physics(cfg)
    c = cfg.commercials
    p = cfg.plant
    base_sec = float(cfg.baseline.furnace_sec_kwh_per_t)
    after_sec = float(cfg.urjalens.furnace_sec_kwh_per_t)
    gross_full = float(res["summary"]["bill_saved_rs"])
    saas_mo = float(c.saas_rs_per_month)
    saas_yr = saas_mo * 12.0
    all_in = float(c.all_in_capex_rs)
    bundle = float(c.savings_capex_rs)
    annual_liquid = float(p.production_days_per_year * p.heats_per_day * p.tonnes_per_heat)
    annual_good = annual_liquid * float(p.casting_yield)
    furnace_step = next((m for m in res["measures"] if m["measure"].startswith("Furnace")), None)
    no_sec = run_scenario(cfg, replace(cfg.urjalens, furnace_sec_kwh_per_t=base_sec))
    gross_no_sec = float(no_sec["baseline"]["total_cost_rs"] - no_sec["final"]["total_cost_rs"])

    def row(key: str, label: str, share: float | None, sec_after: float, gross: float) -> dict:
        net = gross - saas_yr
        pb_all = _payback(all_in, net)
        pb_bundle = _payback(bundle, net)
        return {
            "key": key,
            "label": label,
            "realisation_share": share,
            "furnace_sec_after_kwh_per_t_liquid": sec_after,
            "gross_saving_rs_yr": gross,
            "saas_rs_yr": saas_yr,
            "net_saving_after_saas_rs_yr": net,
            "payback_months_all_in": pb_all if np.isfinite(pb_all) else None,
            "payback_months_savings_bundle": pb_bundle if np.isfinite(pb_bundle) else None,
            "provenance": "modelled",
        }

    return {
        "base_case_formula": "simple payback = capex / ((gross_saving_rs_yr - saas_rs_yr) / 12)",
        "saas_rs_per_month": saas_mo,
        "saas_rs_per_year": saas_yr,
        "capex_cases": {
            "all_in_rs": all_in,
            "savings_bundle_rs": bundle,
            "compliance_rs": float(c.compliance_rs),
            "full_kit_installed_rs": float(c.kit_capex_rs),
            "savings_retrofit_rs": float(c.savings_bundle_rs),
            "label": c.non_schneider_label,
            "exclusions": "Excludes the Rs 25,000 meter-file study, maintenance, finance cost and tax.",
        },
        "inputs": {
            "furnace_sec_baseline_kwh_per_t_liquid": base_sec,
            "furnace_sec_after_kwh_per_t_liquid": after_sec,
            "furnace_sec_delta_kwh_per_t_liquid": round(base_sec - after_sec, 4),
            "furnace_sec_input_note": (
                f"Gross shorter-hold scenario with no extra empty wait (no extra standby or lining loss), derived from twin + "
                f"GPG 50 / Otto Junker physics ({base_sec:.1f} to {after_sec:.1f} kWh/t liquid): "
                f"{physics['avoided_hold_min_per_heat']:.2f} avoided hold min/heat x {physics['hold_kw_mean']:.0f} kW "
                f"({physics['avoided_hold_kwh_per_yr']:,.0f} kWh/yr) plus closed-lid turnaround "
                f"({physics['lid_turnaround_kwh_per_yr']:,.0f} kWh/yr); no melt-phase lid saving claimed. "
                f"The slot shape keeps total heat energy but approximates the ToD price."
            ),
            "avoided_hold_min_per_heat": physics["avoided_hold_min_per_heat"],
            "hold_kw_mean": physics["hold_kw_mean"],
            "avoided_hold_kwh_per_yr": physics["avoided_hold_kwh_per_yr"],
            "lid_turnaround_kwh_per_yr": physics["lid_turnaround_kwh_per_yr"],
            "annual_liquid_t": annual_liquid,
            "annual_good_t": annual_good,
            "casting_yield": float(p.casting_yield),
            "furnace_sec_kwh_saved": float(furnace_step["kwh_saved"]) if furnace_step else None,
            "furnace_sec_rs_saved": float(furnace_step["rs_saved"]) if furnace_step else None,
        },
        "cases": [
            row("full_adoption", "Full adoption (100% of modelled gross saving)", 1.0, after_sec, gross_full),
            row("half_gross_saving", "Half realisation (50% of modelled gross saving)", 0.5, after_sec, gross_full * 0.5),
            row("without_furnace_sec_assumption",
                f"Without furnace holding and lid-turnaround saving ({base_sec:.1f} kWh/t unchanged)",
                None, base_sec, gross_no_sec),
        ],
        "provenance": "modelled",
    }


def tn_results(cfg: PlantConfig = DEFAULT) -> dict:
    """The primary annual scenario on the live (TN HT) tariff and current grid EF."""
    from .cycle import furnace_sec_physics
    result = scenario_results(cfg)
    result["tariff"] = cfg.tariff.name
    result["grid_ef_t_per_mwh"] = cfg.carbon.grid_ef_t_per_mwh
    result["furnace_physics"] = furnace_sec_physics(cfg)
    cycle_min = None
    try:
        from .cycle import heat_cycle
        cycle_min = heat_cycle(cfg).minutes
    except ValueError:
        pass
    result["capex"] = cfg.commercials.capex_table()
    result["notes"] = [
        "Same representative-day annual model as Round 1, re-rated on the TN HT tariff. Heats are placed by "
        f"the live MILP scheduler with the {cycle_min}-minute planning cycle on {cfg.scheduler.slot_minutes}-minute "
        "slots; the furnace is priced with the scheduler's slot profile at the exact starts, averaged into "
        "15-minute blocks. That slot shape keeps total heat energy but approximates the ToD price because the "
        "reduction lands in melt slots rather than separate hold, standby and restart minutes. "
        "The before-plan is the tariff-blind feasible reference solved on the same inputs.",
        "Cooling runs from the first heat to power-off plus the after-run under each plan; the after-run wraps "
        "past midnight. The ToD measure therefore includes the cooling-window change (see annual.scheduler_bridge).",
        f"Demand billed on max(MD, {cfg.tariff.demand_floor_share:.0%} of {cfg.plant.contract_demand_kva:,.0f} kVA); "
        "MD reductions below the floor save nothing.",
        "kWh billing: APFC/PF tuning has no bill value while PF stays at or above "
        f"{cfg.tariff.pf_penalty_below:.2f}." if cfg.tariff.pf_penalty_below else "kWh billing.",
        "Both ToD peaks fall inside the two-shift day, so ToD scheduling is worth less than in Round 1.",
    ]
    return result


def scenario_row(key: str, label: str, results: dict, cfg: PlantConfig) -> dict:
    """One row of the Impact scenario table."""
    s = results["summary"]
    return {"key": key, "label": label, "bill_rs": results["baseline"]["total_cost_rs"],
            "bill_saved_rs": s["bill_saved_rs"], "bill_saved_pct": s["bill_saved_pct"],
            "kwh_saved": s["kwh_saved"], "kwh_saved_pct": s["kwh_saved_pct"], "t_co2_saved": s["t_co2_saved"],
            "payback_months": s["payback_months_all_capex"],
            "conservative_bill_saved_rs": results["conservative"]["bill_saved_rs"],
            "grid_ef_t_per_mwh": cfg.carbon.grid_ef_t_per_mwh, "tariff": cfg.tariff.name,
            "provenance": "modelled"}


def scale_up(results: dict, plants: int = SCALE_PLANTS, avg_plant_gwh: float = SCALE_AVG_PLANT_GWH,
             grid_ef_t_per_mwh: float | None = None) -> dict:
    """Round-1 scale-up method: N plants x an average cluster plant x the model's % saving.

    The modelled plant (about 5 GWh/yr) is larger than an average cluster
    foundry, so its percentage savings, not its absolute savings, are applied.
    """
    if not isinstance(plants, int) or plants < 0:
        raise ValueError("plants must be a non-negative integer")
    if not avg_plant_gwh >= 0:
        raise ValueError("avg_plant_gwh must be non-negative")
    base = results["baseline"]
    ef = grid_ef_t_per_mwh if grid_ef_t_per_mwh is not None else results.get("grid_ef_t_per_mwh", DEFAULT.carbon.grid_ef_t_per_mwh)
    rs_per_kwh = base["total_cost_rs"] / base["annual_kwh"]
    fleet_gwh = plants * avg_plant_gwh

    def block(key):
        s = results[key]
        kwh_pct = s["kwh_saved_pct"] if "kwh_saved_pct" in s else s["kwh_saved"] / base["annual_kwh"]
        gwh = fleet_gwh * kwh_pct
        rs_crore = fleet_gwh * 1e6 * rs_per_kwh * s["bill_saved_pct"] / 1e7
        t_co2 = gwh * 1000 * ef
        site_mwh = avg_plant_gwh * 1000 * kwh_pct
        presentation = {"gwh_saved": round(gwh), "kt_co2_saved": round(t_co2 / 1000), "rs_crore_saved": round(rs_crore),
                        "per_site_mwh_saved": round(site_mwh), "per_10_sites_gwh_saved": round(10 * site_mwh / 1000, 1),
                        "text": (f"{label_plants}: about {round(gwh):,} GWh, {round(t_co2 / 1000):,} kt CO2 and "
                                 f"Rs {round(rs_crore):,} crore a year")}
        return {"gwh_saved": gwh, "t_co2_saved": t_co2, "rs_crore_saved": rs_crore,
                "kwh_saved_pct": kwh_pct, "bill_saved_pct": s["bill_saved_pct"], "presentation": presentation}

    label_plants = SCALE_LABEL if plants == SCALE_PLANTS else f"{plants:,} similar hypothetical adopters"
    return {"plants": plants, "avg_plant_gwh": avg_plant_gwh, "fleet_gwh": fleet_gwh,
            "rs_per_kwh": rs_per_kwh, "grid_ef_t_per_mwh": ef, "provenance": "modelled",
            "label": label_plants,
            "method": (f"{label_plants}: an average {avg_plant_gwh:g} GWh/yr cluster foundry each (Round-1 method, "
                       f"assumption) x the model's % kWh and % bill saving; CO2 at {ef:.3f} t/MWh; "
                       f"bill value at the model's average Rs {rs_per_kwh:.2f}/kWh. A fleet scenario with full "
                       "adoption and no selection loss, not a market estimate; it depends on load factor, contract and mix."),
            "base": block("summary"), "conservative": block("conservative")}


def scheduler_bridge(cfg: PlantConfig = DEFAULT, day: date = PLAN_DAY) -> dict:
    """Itemise the daily scheduler saving x production days against the annual ToD measure.

    Items: (1) the Scheduler default inputs (after-practice static base load) x
    days; (2) representative-day loads and PF at the ToD step (the practices the
    annual model actually schedules); (3) furnace priced in 15-minute blocks
    instead of slots (energy preserving, so ~0); (4) the cooling window that
    moves with the plan; (5) other loads; (6) demand and PF charges. The items
    sum to the annual ToD measure exactly.
    """
    from .scheduler import inputs_from_config, optimise
    if not _milp_mode(cfg):
        raise ValueError("The bridge applies to the milp_cycle annual model")
    nd, tar = cfg.plant.production_days_per_year, cfg.tariff
    page = optimise(inputs_from_config(cfg, day))
    page_daily = float(page.saving_rs) if page.reference_feasible else float("nan")
    p_tod = tod_step_practices(cfg)
    plans = _milp_plans(cfg, p_tod)
    ref_h, opt_h = plans["reference"], plans["optimised"]
    before, after = build_day(p_tod, ref_h, cfg), build_day(p_tod, opt_h, cfg)
    hours = np.arange(STEPS) / STEPS_PER_HOUR
    tod = np.array([tod_multiplier(h, tar) for h in hours])
    unit = 1 / p_tod.power_factor if tar.billing_unit == "kVAh" else 1.0

    def cost(load):
        return float((load * tod).sum() / STEPS_PER_HOUR * nd * tar.energy_rs_per_unit * unit)
    furnace = cost(before["induction_furnace"]) - cost(after["induction_furnace"])
    cooling = cost(before["cooling_water"]) - cost(after["cooling_water"])
    others = sum(cost(before[k]) - cost(after[k]) for k in before if k not in ("induction_furnace", "cooling_water"))
    step = next(m for m in run_scenario(cfg, cfg.urjalens)["steps"] if m["measure"].startswith("ToD"))
    page_annual = page_daily * nd
    tod_inputs = plans["saving_rs_day"] * nd
    items = [
        {"item": f"Scheduler default next day x {nd} production days", "rs_yr": page_annual,
         "basis": f"Rs {page_daily:,.2f}/day on the after-practice static base-load forecast"},
        {"item": "Representative-day loads and PF at the ToD step", "rs_yr": tod_inputs - page_annual,
         "basis": "Same MILP on the practices in force at the scheduling step (SEC, base load, PF held fixed)"},
        {"item": "Furnace priced in 15-minute blocks (energy-preserving averaging)", "rs_yr": furnace - tod_inputs,
         "basis": "Slot profile averaged into DISCOM blocks; band edges on whole hours, so energy by band is unchanged"},
        {"item": "Cooling window moves with the plan (interaction)", "rs_yr": cooling,
         "basis": "Cooling runs first heat to power-off + after-run under each plan"},
        {"item": "Other loads", "rs_yr": others, "basis": "Fixed loads do not depend on the plan"},
        {"item": "Demand and PF charges", "rs_yr": step["rs_saved"] - furnace - cooling - others,
         "basis": "MD below the 90% floor in both plans; PF rule unchanged"},
    ]
    return {"daily_saving_rs": page_daily, "production_days": nd, "daily_x_days_rs": page_annual,
            "annual_tod_measure_rs": step["rs_saved"], "annual_tod_measure_kwh": step["kwh_saved"],
            "items": items, "reconciles": bool(abs(sum(i["rs_yr"] for i in items) - step["rs_saved"]) < 1e-6 * max(1, abs(step["rs_saved"]))),
            "reference_hours": ref_h, "optimised_hours": opt_h, "provenance": "modelled"}


def cooling_after_run_sensitivity(cfg: PlantConfig = DEFAULT, hours: Sequence[float] = (2, 4, 5, 6)) -> list[dict]:
    """Annual effect of the OEM cooling after-run (an input), with the wrap past midnight."""
    rows = []
    for h in hours:
        after = replace(cfg.urjalens, cooling_after_run_h=float(h))
        s = run_scenario(cfg, after)
        steps = {m["measure"]: m for m in s["steps"]}
        cooling = steps["Cooling-pump interlock + VFD"]
        summary = _summary(s["baseline"], s["final"], cfg)
        rows.append({"after_run_h": float(h), "cooling_measure_rs": cooling["rs_saved"],
                     "cooling_measure_kwh": cooling["kwh_saved"],
                     "tod_measure_rs": steps["ToD-aware heat scheduling"]["rs_saved"],
                     "bill_saved_rs": summary["bill_saved_rs"], "kwh_saved": summary["kwh_saved"],
                     "provenance": "modelled"})
    return rows


def lender_downside(cfg: PlantConfig, saving_rs_month: float, shortfall: float | None = None,
                    months: int = 36) -> dict:
    """Zero plan financier view: receipts under a savings shortfall vs the principal.

    The Zero plan funds the Full kit + savings bundle only (compliance items are
    the owner's). Receipts = share x saving x (1 - shortfall) per month;
    undiscounted, before cost of funds, service, defaults and tax.
    """
    c = cfg.commercials
    shortfall = c.lender_shortfall_share if shortfall is None else float(shortfall)
    if not 0 <= shortfall <= 1 or not np.isfinite(saving_rs_month) or months <= 0:
        raise ValueError("shortfall must lie in [0, 1], saving must be finite and months positive")
    principal = c.zero_financed_rs

    def case(cut):
        receipts = max(0.0, saving_rs_month) * (1 - cut) * c.zero_capex_share_of_savings
        total = receipts * months
        return {"shortfall": cut, "receipts_rs_month": receipts, "receipts_rs_total": total,
                "recovery_months": principal / receipts if receipts > 0 else None,
                "surplus_rs": total - principal, "recovers_principal": bool(total >= principal)}
    base, down = case(0.0), case(shortfall)
    return {"principal_rs": principal, "funds": list(c.zero_funds), "share_of_savings": c.zero_capex_share_of_savings,
            "months": months, "saving_rs_month": saving_rs_month, "base": base, "downside": down,
            "break_even_shortfall": (1 - principal / (max(0.0, saving_rs_month) * c.zero_capex_share_of_savings * months)
                                     if saving_rs_month > 0 else None),
            "basis": ("Zero funds the Full kit + savings bundle only. Undiscounted receipts before cost of funds, "
                      "service, defaults and tax; all non-Schneider capex is a planning assumption, no quote."),
            "provenance": "modelled"}


def owner_options(cfg: PlantConfig = DEFAULT, monthly_md_kva=None, annual_kwh: float | None = None,
                  candidates=(1850.0, 1800.0, 1750.0)) -> dict:
    """TN owner options, never added to the headline: CD right-sizing and the green tariff."""
    from .tariff import contract_demand_rightsizing, green_tariff_option
    out = {"green_tariff": green_tariff_option(cfg.tariff, cfg.carbon.grid_ef_t_per_mwh, annual_kwh),
           "in_headline": False, "provenance": "modelled"}
    if monthly_md_kva is not None:
        out["contract_demand"] = contract_demand_rightsizing(monthly_md_kva, cfg.tariff,
                                                             cfg.plant.contract_demand_kva, candidates)
    return out
