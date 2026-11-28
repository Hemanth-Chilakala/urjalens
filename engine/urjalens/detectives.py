"""Eight auditable waste rules, with timestamped evidence and ToD kVAh pricing."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .aggregate import apparent_kva, interpolate_short_gaps
from .config import CHANNELS, CHANNEL_LABELS, PlantConfig
from .heats import HOLD_CEILING_SHARE, MELT_ON_SHARE, OFF_KW
from .model import Evidence, Finding
from .tariff import _step_hours, band_mask, rate_rs_per_unit, tod_band

rate_rs_per_kvah = rate_rs_per_unit  # older name; the unit follows the tariff

# Assumptions: operational alert thresholds; these are rules, not measured plant facts.
REFERENCE_DAYS = 28
MONTH_DAYS = 30
WARNING_RS = 3_000.0
CRITICAL_RS = 20_000.0
IDLE_MARGIN_KW = 2.0
MIN_IDLE_MIN = 30
LEAK_SHARE_ALERT = 0.18
PF_ALERT = 0.96
PF_MIN_MIN = 15  # The PF target is the configured after-practice PF (one target).
DEMAND_ALERT_SHARE = 0.90
ANOMALY_Z = 4.0
ANOMALY_MIN_MIN = 30
ANOMALY_MIN_KW = 5.0
ANOMALY_RELATIVE_FLOOR = 0.10
MIN_PROFILE_WEEKS = 2
HOLD_ALERT_MULTIPLE = 2.5
# Assumption: half-hour time-of-week bins pool four weekly reference observations.
PROFILE_BIN_MIN = 30
MAD_NORMAL_SCALE = 1.4826
# Assumptions: confidence grades and reference/no-demand classification floors.
RULE_CONFIDENCE = 0.90
ANOMALY_CONFIDENCE = 0.75
STANDBY_FLOOR_QUANTILE = 0.05
NO_DEMAND_SAND_SHARE = 0.50


def _runs(mask: np.ndarray, minimum: int = 1) -> list[tuple[int, int]]:
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    return [(int(a), int(b)) for a, b in zip(edges[::2], edges[1::2]) if b - a >= minimum]


def _window(readings, cfg, start, end, reference):
    start, end = pd.Timestamp(start), pd.Timestamp(end)
    if start.tzinfo is None or end.tzinfo is None:
        raise ValueError("start and end must be timezone-aware")
    if end <= start:
        raise ValueError("end must follow start")
    frame = readings.loc[(readings.index >= start) & (readings.index < end)].copy()
    frame.index = frame.index.tz_convert(cfg.plant.timezone)
    if reference is None:
        reference = readings.loc[(readings.index >= start - pd.Timedelta(days=REFERENCE_DAYS)) & (readings.index < start)]
    reference = reference.copy()
    reference.index = reference.index.tz_convert(cfg.plant.timezone)
    return frame, reference


def _profile_deviation(frame, ref, channel):
    bins = 1440 // PROFILE_BIN_MIN
    ref_slots = ref.index.day_of_week * bins + (ref.index.hour * 60 + ref.index.minute) // PROFILE_BIN_MIN
    slots = frame.index.day_of_week * bins + (frame.index.hour * 60 + frame.index.minute) // PROFILE_BIN_MIN
    med = ref[channel].groupby(ref_slots).median()
    mad = (ref[channel] - pd.Series(ref_slots, index=ref.index).map(med)).abs().groupby(ref_slots).median()
    expected = pd.Series(slots).map(med).to_numpy()
    scale = np.maximum(pd.Series(slots).map(mad).to_numpy() * MAD_NORMAL_SCALE,
                       np.maximum(ANOMALY_MIN_KW / ANOMALY_Z, np.abs(expected) * ANOMALY_RELATIVE_FLOOR))
    deviation = frame[channel].to_numpy() - expected
    return deviation, (deviation / scale > ANOMALY_Z) & (deviation > ANOMALY_MIN_KW)


def rupees(value: float) -> str:
    """Rounded rupees with Indian digit grouping; parameters retain raw values."""
    digits = str(int(round(abs(value))))
    tail, head = digits[-3:], digits[:-3]
    parts = []
    while head:
        parts.insert(0, head[-2:])
        head = head[:-2]
    return ("\u2212" if value < 0 else "") + "\u20b9" + ",".join(parts + [tail])


_PLAN_CACHE = {}


def _peak_plan(cfg, day, heats, frame):
    from .scheduler import inputs_from_config, optimise
    # Suppress pricing when a long outage or omitted partial heat prevents an
    # apples-to-apples count/energy comparison with the scheduler.
    if frame.furnace.isna().any() or not np.isclose(frame.furnace.sum()/60, heats.kwh.sum(), rtol=.02):
        return None
    # Mean energy is inferred only from complete meter signatures, never truth.
    energy = float(heats.kwh.mean())
    cycle_min = float((heats.end - heats.start).dt.total_seconds().mean()/60 + np.mean(cfg.twin.tap_off_min_range))
    heat_slots = int(np.ceil(cycle_min / cfg.scheduler.slot_minutes))
    key = (repr(cfg), day, energy, heat_slots, pd.util.hash_pandas_object(frame).sum())
    if key not in _PLAN_CACHE:
        inp = inputs_from_config(cfg, day.date(), n_heats=len(heats), kwh_per_heat=energy, heat_slots=heat_slots,
                                 base_load_kw=np.zeros((cfg.plant.shift_end_hour - cfg.plant.shift_start_hour) * 60 // cfg.scheduler.slot_minutes))
        # Use measured non-furnace slot means in the same horizon and measured PF.
        horizon = pd.date_range(day + pd.Timedelta(hours=inp.horizon_start_hour), periods=len(inp.base_load_kw), freq=f"{inp.slot_minutes}min")
        base = (frame.incomer_kw - frame.furnace).resample(f"{inp.slot_minutes}min").mean().reindex(horizon)
        if base.isna().any():
            return None
        inp.base_load_kw = base.to_numpy()
        inp.power_factor = float(frame.incomer_kw.sum() / apparent_kva(frame).sum())
        inp.baseline_starts = []          # the observed day is the comparator, not a reference plan
        result = optimise(inp, time_limit_s=.5)
        # A time-limit incumbent is not an optimum; suppress unsupported savings.
        _PLAN_CACHE[key] = (inp, result)
        if len(_PLAN_CACHE) > 512:
            _PLAN_CACHE.pop(next(iter(_PLAN_CACHE)))
    inp, result = _PLAN_CACHE[key]
    if result.status != "optimal":
        return None
    kva = apparent_kva(frame)
    pf = frame.incomer_kw / kva
    actual = float((frame.furnace * cfg.tariff.unit_factor(pf) * rate_rs_per_unit(frame.index, cfg.tariff)).sum() / 60)
    origin = day + pd.Timedelta(hours=inp.horizon_start_hour)
    slots = pd.date_range(origin, periods=len(inp.base_load_kw), freq=f"{inp.slot_minutes}min")
    base_cost = float(np.dot(inp.base_load_kw, rate_rs_per_unit(slots, cfg.tariff)) * inp.slot_minutes / 60
                      * cfg.tariff.unit_factor(inp.power_factor))
    optimum = result.cost_rs - base_cost
    optimal_starts = pd.DatetimeIndex(result.starts)
    in_peak = lambda ts: tod_band(ts.hour + ts.minute / 60, cfg.tariff) == "peak"
    # Match sorted starts: which peak heats can actually move to a cheaper band?
    actual_starts = pd.DatetimeIndex(heats.sort_values("start").start)
    moved = [(a, b) for a, b in zip(actual_starts, optimal_starts) if in_peak(a) and not in_peak(b)]
    # A partial-peak heat can save money without moving its start out of peak.
    changed = moved or [(a, b) for a, b in zip(actual_starts, optimal_starts) if abs((a-b).total_seconds()) >= 900]
    destinations = [b.strftime("%H:%M") for _, b in changed]
    move_to = (f"{min(destinations)}\u2013{max(destinations)}" if destinations else "the solver's start slots")
    heat_span = pd.Timedelta(minutes=inp.heat_slots * inp.slot_minutes)
    peak_required = any(band_mask(pd.date_range(b, b + heat_span, freq="5min", inclusive="left"), cfg.tariff).any()
                        for b in optimal_starts)
    return {"avoidable_rs": max(0, actual - optimum), "actual_furnace_cost_rs": actual,
            "optimal_furnace_cost_rs": optimum, "heats_to_move": len(changed), "move_to": move_to,
            "n_heats": len(heats), "mean_heat_kwh": energy, "cycle_min": cycle_min,
            "heat_slots": heat_slots, "slot_minutes": inp.slot_minutes,
            "optimal_starts": result.starts, "peak_required": peak_required,
            "basis": "Observed furnace energy cost minus the proven MILP optimum for the same heat count and mean detected kWh, measured base load and PF. " +
                     ("The optimum still occupies peak hours; only the remaining difference is avoidable." if peak_required else "The feasible optimum finishes before peak.") +
                     " Occupied duration includes detected charging/sample pauses plus configured tap time, rounded up to slots; constant occupied power conserves heat energy."}


def run_detectives(readings: pd.DataFrame, heats: pd.DataFrame, cfg: PlantConfig,
                   start: pd.Timestamp, end: pd.Timestamp, *, reference: pd.DataFrame | None = None) -> list[Finding]:
    """Price daily root-cause occurrences using the trailing 28 calendar days.

    A batch of cheap rules computes daily occurrences (including the finding day),
    with historical time-of-week comparators. Missing minutes are never OFF.
    Monthly estimates describe recurrence, not additive verified savings.
    """
    # Validate before handling an empty window.
    selected, _ = _window(readings, cfg, start, end, reference)
    if selected.empty:
        return []
    start, end = pd.Timestamp(start), pd.Timestamp(end)
    lo = start.normalize() - pd.Timedelta(days=27)
    # Include history for profiles, MD and interlock context; interpolation can
    # cross a reporting boundary, but cannot bridge a long outage.
    source = interpolate_short_gaps(readings.loc[(readings.index >= lo - pd.Timedelta(days=29)) & (readings.index < end)])
    # Price each daily occurrence once over its full evidence: a window that
    # starts mid-day still evaluates that whole day, then keeps the findings
    # whose evidence reaches into the window.
    day_start = max(start.normalize(), source.index[0]) if len(source) else start
    visible = _rules(source, heats, cfg, day_start, end, reference=interpolate_short_gaps(reference) if reference is not None else None)
    visible = [f for f in visible if max(pd.Timestamp(e.end) for e in f.evidence) > start]
    if not visible:
        return []
    occurrences = (visible if lo <= source.index[0].normalize() else
                   _rules(source, heats, cfg, lo, end, _history_types={f.detective for f in visible}))
    for finding in visible:
        day = pd.Timestamp(finding.evidence[0].start).normalize()
        history = [f for f in occurrences if f.detective == finding.detective and f.root_cause == finding.root_cause
                   and day - pd.Timedelta(days=27) <= pd.Timestamp(f.evidence[0].start).normalize() <= day]
        count = len({pd.Timestamp(f.evidence[0].start).date() for f in history})
        mean_cost = float(np.mean([f.params["rs_per_occurrence"] for f in history])) if history else finding.params["rs_per_occurrence"]
        monthly = mean_cost * max(1, count) * MONTH_DAYS / REFERENCE_DAYS
        basis = finding.params["basis"]
        if finding.detective == "max_demand":
            monthly = finding.rs_per_month
        elif finding.detective == "power_factor":
            # Ongoing means the latest known PF at this window end is still low.
            tail = source.loc[(source.index >= pd.Timestamp(start)) & (source.index < end)]
            valid_pf = (tail.incomer_kw / apparent_kva(tail)).dropna()
            if len(valid_pf) and valid_pf.iloc[-1] < PF_ALERT:
                monthly = finding.params["rs_per_occurrence"] * MONTH_DAYS
                basis += " The APFC fault is still active at the window end, so ongoing daily penalty is multiplied by 30."
            else:
                basis += " The fault has ended; observed recurrence is used."
        if finding.detective != "max_demand":
            basis += f" This root cause fired on {count} days in the trailing 28 days; mean occurrence cost \u00d7 max(1, days) \u00d7 30/28 applies unless an active PF fault overrides it."
        finding.rs_per_month = monthly
        if finding.kwh_per_month:
            mean_energy = float(np.mean([f.params["kwh"] for f in history])) if history else finding.params["kwh"]
            finding.kwh_per_month = mean_energy * max(1, count) * MONTH_DAYS / REFERENCE_DAYS
        finding.params.update(occurrences_28d=count, mean_rs_per_occurrence=mean_cost, rs_per_month=monthly, basis=basis)
        finding.severity = "critical" if monthly >= CRITICAL_RS else ("warning" if monthly >= WARNING_RS else "info")
    return visible


def _rules(readings: pd.DataFrame, heats: pd.DataFrame, cfg: PlantConfig,
                   start: pd.Timestamp, end: pd.Timestamp, *,
                   reference: pd.DataFrame | None = None, _history_types=None) -> list[Finding]:
    """Cheap daily occurrences before frequency pricing."""
    frame, ref = _window(readings, cfg, start, end, reference)
    if frame.empty:
        return []
    idx = frame.index
    step = _step_hours(idx)
    step_min = step * 60
    n = len(frame)
    kva = apparent_kva(frame).to_numpy()
    kw = frame.incomer_kw.to_numpy()
    pf = np.divide(kw, kva, out=np.full(n, np.nan), where=kva > 0)
    rates = rate_rs_per_unit(idx, cfg.tariff)
    # Billed units per kWh at each minute: 1/PF on kVAh billing, 1 on kWh billing.
    unit = cfg.tariff.unit_factor(pf) * np.ones(n)
    tariff = cfg.tariff
    day_labels = idx.normalize()
    hours = idx.hour + idx.minute / 60
    shift = (idx.day_of_week != 6) & (hours >= cfg.plant.shift_start_hour) & (hours < cfg.plant.shift_end_hour)
    furnace = frame.furnace.to_numpy()
    no_demand = ~shift & (furnace < OFF_KW)
    lunch_a, lunch_b = [int(s.split(":")[0]) + int(s.split(":")[1]) / 60 for s in cfg.twin.lunch_break]
    no_demand |= (hours >= lunch_a) & (hours < lunch_b) & (frame.sand_plant.to_numpy() < cfg.loads.fixed["sand_plant_moulding"][0] * NO_DEMAND_SAND_SHARE)
    findings: list[Finding] = []

    def emit(detective, root, channel, waste, mask, title, detail, *, owner="maintenance",
             confidence=RULE_CONFIDENCE, minimum=MIN_IDLE_MIN, direct_cost=None, params=None,
             billing_only=False):
        waste = np.asarray(waste, dtype=float)
        mask = np.asarray(mask, dtype=bool) & np.isfinite(waste) & (waste > 0) & np.isfinite(pf) & (pf > 0)
        if not mask.any():
            return
        # Split at midnight so IDs, evidence and affected-day pricing are stable.
        for day in day_labels[mask].unique():
            day_mask = mask & (day_labels == day)
            spans = _runs(day_mask, max(1, int(np.ceil(minimum / step_min))))
            if not spans:
                continue
            accepted = np.zeros(n, dtype=bool)
            evidence = []
            for a, b in spans:
                accepted[a:b] = True
                finish = idx[b - 1] + pd.Timedelta(hours=step)
                evidence.append(Evidence(idx[a].isoformat(), finish.isoformat(), channel,
                    None if billing_only else float(waste[a:b].sum() * step), detail))
            energy = float(waste[accepted].sum() * step)
            cost_day = float((waste[accepted] * unit[accepted] * rates[accepted]).sum() * step)
            if direct_cost is not None:
                cost_day = float(direct_cost)
            monthly = cost_day
            if params and "cost_override" in params:
                cost_day = float(params["cost_override"])
                monthly = cost_day
            duration = float(accepted.sum() * step)
            values = {"kw": energy / duration, "hours": duration,
                      "kwh": energy, "rs_per_day": cost_day,
                      "rs_per_occurrence": cost_day, "rs_per_month": monthly,
                      "start": evidence[0].start, "end": evidence[-1].end,
                      "action": detail, "basis": "Available minute energy is priced at its observed ToD rate and measured PF; long gaps are excluded."}
            values.update(params or {})
            first, last = pd.Timestamp(evidence[0].start), pd.Timestamp(evidence[-1].end)
            fact_title = title
            if detective == "furnace_holding":
                today_heats = selected.loc[(selected.start >= day) & (selected.start < day + pd.Timedelta(days=1))]
                values["max_hold_min"] = float(today_heats.hold_min.max())
                fact_title = f"Furnace holding reached {values['max_hold_min']:g} min"
            elif detective == "power_factor":
                values["min_pf"] = float(np.nanmin(pf[accepted]))
                fact_title = f"Power factor fell to {values['min_pf']:.2f}"
            elif detective == "cooling_after_run":
                after = cooling_elapsed[accepted]
                hours_after = float(np.nanmax(after)) if np.isfinite(after).any() else None
                values["hours_after_last_heat"] = hours_after
                values["hours_beyond_after_run"] = duration
                allowed = cfg.urjalens.cooling_after_run_h
                # Continuous run from the last heat: count the allowed after-run too.
                continuous = hours_after is not None and hours_after <= duration + allowed + 0.1
                ran = duration + allowed if continuous else duration
                values["hours_run"] = ran
                fact_title = f"Cooling ran {ran:.1f} h after the last heat"
            actions = {
                "off_shift_idle": f"Isolate {channel.replace('_', ' ')} at shift end.",
                "compressor_leak": "Find and fix air leaks; isolate unused lines.",
                "cooling_after_run": "Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement.",
                "furnace_holding": "Have moulds ready before the next heat.",
                "power_factor": "Check APFC stages and capacitor fuses.",
                "max_demand": "Stagger sand-plant and furnace starts.",
                "anomaly": "Check the load and its meter.",
                "peak_melting": detail,
            }
            action = actions[detective]
            values["action"] = action
            text = f"{energy / duration:.0f} kW for {duration:.1f} h \u00b7 {rupees(cost_day)} today \u00b7 {action}"
            if detective == "cooling_after_run":
                text = f"{energy / duration:.0f} kW \u00b7 {rupees(cost_day)} today \u00b7 {action}"
            if detective in ("power_factor", "peak_melting", "max_demand"):
                text = f"{rupees(cost_day)} today \u00b7 {action}"
                if detective == "max_demand":
                    text = f"{rupees(monthly)}/month demand-charge risk if repeated \u00b7 {action}"
                elif detective == "power_factor" and tariff.billing_unit == "kWh":
                    text = (f"{rupees(cost_day)} today; no TN charge until PF < {tariff.pf_penalty_below:.2f}; raises kVA and losses \u00b7 {action}"
                            if tariff.pf_penalty_below else f"{rupees(cost_day)} today \u00b7 {action}")
            kind = "risk" if detective == "max_demand" else "opportunity"
            values["kind"] = kind
            findings.append(Finding(id=f"{detective}:{root}:{first.date()}", detective=detective,
                severity="critical" if monthly >= CRITICAL_RS else ("warning" if monthly >= WARNING_RS else "info"),
                title=fact_title.format(start=first.strftime("%H:%M"), end=last.strftime("%H:%M")), body=text,
                key=f"finding.{root}", params=values, root_cause=root, channel=channel,
                rs_per_month=monthly, kwh_per_month=0.0 if billing_only else energy,
                confidence=confidence, owner_role=owner, evidence=evidence, provenance="simulated", kind=kind))

    # A learned floor cannot legitimise a continuously running motor: cap it by
    # the configured safe standby (zero for isolated motors; night lighting after).
    # Cooling is not an idle-isolation candidate: furnace-coil cooling has one
    # finding only (cooling_after_run), which never advises isolating it.
    for channel in ("compressor", "lighting"):
        safe = cfg.urjalens.night_lighting_kw if channel == "lighting" else 0.0
        learned = float(ref[channel].quantile(STANDBY_FLOOR_QUANTILE)) if len(ref) else safe
        floor = min(safe, learned)
        waste = np.maximum(0, frame[channel].to_numpy() - floor)
        mask = no_demand & ~shift & (waste > IDLE_MARGIN_KW)
        emit("off_shift_idle", f"{channel}_night", channel, waste, mask,
             f"{CHANNEL_LABELS[channel]} ran {{start}}–{{end}} without production",
             f"Isolate {CHANNEL_LABELS[channel].lower()} outside production")

    comp = frame.compressor.to_numpy()
    for day in day_labels.unique():
        daily = day_labels == day
        night_values = comp[daily & no_demand & (comp > 0)]
        if not len(night_values):
            continue
        night_mean = float(night_values.mean())
        leak_kw = max(0, night_mean - cfg.loads.compressor_unload_kw)
        leak_share = leak_kw / (cfg.loads.compressor_prod_air_kw + leak_kw)
        daily_shift = daily & shift
        shift_mean = float(comp[daily_shift].mean()) if daily_shift.any() else cfg.loads.compressor_prod_air_kw
        index = night_mean / max(1, shift_mean)
        if leak_share > LEAK_SHARE_ALERT:
            # Averaging whole load/unload cycles at no demand estimates the
            # persistent leak (an idle electrical-load estimate). It is priced
            # only over production-shift minutes: night idle running is already
            # priced by off_shift_idle, so the two never overlap.
            priced = daily & shift & ~no_demand & (comp > 0)
            emit("compressor_leak", "compressor_leaks", "compressor", np.full(n, leak_kw),
                 priced, f"Air leaks: about {leak_share:.0%} of compressor load",
                 f"No-demand/shift index {index:.2f}; leaks about {leak_share:.0%} (idle electrical-load estimate), priced in shift only",
                 params={"leak_index": round(index, 3), "leak_pct": round(leak_share * 100, 1), "leak_kw": leak_kw,
                         "basis": "Leak kW = mean no-demand compressor kW minus unload kW, priced at the observed ToD rate during production-shift minutes only; night idle running belongs to the off-shift finding."})

    cooling_mask = (furnace < OFF_KW) & (frame.cooling.to_numpy() > IDLE_MARGIN_KW)
    source = readings.loc[(readings.index >= pd.Timestamp(start) - pd.Timedelta(days=1)) & (readings.index < end), "furnace"]
    last_active = pd.Series(np.where(source.to_numpy() >= OFF_KW, source.index.as_unit("ns").asi8, np.nan), index=source.index).ffill().reindex(idx).to_numpy()
    cooling_elapsed = (idx.as_unit("ns").asi8 - last_active) / 3.6e12
    cooling_mask &= np.isnan(cooling_elapsed) | (cooling_elapsed > cfg.urjalens.cooling_after_run_h)
    emit("cooling_after_run", "cooling_night", "cooling", frame.cooling.to_numpy(), cooling_mask,
         "Cooling ran after the last heat",
         "Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement",
         params={"allowed_after_run_h": cfg.urjalens.cooling_after_run_h,
                 "basis": f"Cooling minutes more than {cfg.urjalens.cooling_after_run_h:g} h after the last furnace activity, priced at the observed ToD rate. The OEM coil-cooling requirement decides what is safe to stop; this is not advice to isolate cooling."})

    selected = heats.loc[(heats.end > pd.Timestamp(start)) & (heats.start < pd.Timestamp(end))] if len(heats) else heats
    target_hold = cfg.twin.hold_median_min_after
    holding_waste = np.zeros(n)
    for heat in selected.itertuples(index=False):
        if heat.hold_min < target_hold * HOLD_ALERT_MULTIPLE:
            continue
        signature = readings.furnace.loc[heat.melt_end:heat.end]
        holding = (signature >= OFF_KW) & (signature <= cfg.plant.furnace_power_kw * HOLD_CEILING_SHARE)
        excess = holding & (holding.cumsum() * step_min > target_hold)
        mask = excess.reindex(idx, fill_value=False).to_numpy()
        holding_waste[mask] = furnace[mask]
    # SEC is diagnostic context, never used to manufacture an unmetered saving.
    valid = selected.dropna(subset=["grade", "sec_kwh_per_t"]) if len(selected) else selected
    sec_note = ""
    if len(valid):
        first_ids = set(heats.sort_values("start").groupby(pd.DatetimeIndex(heats.sort_values("start").start).date).head(1).heat_id)
        benchmarks = [cfg.twin.melt_kwh_per_t.get(h.grade, np.nan) * (1 + (cfg.twin.cold_start_penalty if h.heat_id in first_ids else 0)) for h in valid.itertuples()]
        sec_note = f"; matched SEC {valid.sec_kwh_per_t.mean():.0f} vs grade melt benchmark {np.mean(benchmarks):.0f} kWh/t (first-heat cold start included)"
    max_hold = float(selected.hold_min.max()) if len(selected) else 0.0
    emit("furnace_holding", "furnace_holding", "furnace", holding_waste, holding_waste > 0,
         f"Furnace holding reached {max_hold:g} min", f"Target hold {target_hold:g} min{sec_note}",
         owner="production", minimum=1, params={"target_hold_min": target_hold, "max_hold_min": max_hold,
             "alert_hold_min": target_hold * HOLD_ALERT_MULTIPLE,
             "basis": f"Only terminal holding of at least {target_hold * HOLD_ALERT_MULTIPLE:g} min triggers an alert; measured holding energy after the first {target_hold:g} min is priced at observed ToD and PF. Charging dips before the final melt end are excluded."})

    for day in (day_labels.unique() if _history_types is None or "peak_melting" in _history_types else []):
        daily_heats = selected.loc[(selected.start >= day) & (selected.start < day + pd.Timedelta(days=1))]
        if not len(daily_heats):
            continue
        daily = day_labels == day
        plan = _peak_plan(cfg, day, daily_heats, frame.loc[daily])
        if plan is None or plan["avoidable_rs"] < 500:
            continue
        peak_mask = daily & band_mask(idx, tariff, "peak") & (furnace > cfg.plant.furnace_power_kw * MELT_ON_SHARE)
        if not peak_mask.any():
            continue
        detail = f"Move {plan['heats_to_move']} heats to {plan['move_to']}; follow the mould-ready plan."
        emit("peak_melting", "peak_melting", "furnace", np.maximum(0, furnace), peak_mask,
             f"{plan['heats_to_move']} heats have a cheaper feasible start", detail,
             owner="production", minimum=1, billing_only=True,
             params={**plan, "cost_override": plan["avoidable_rs"]})

    pf_target = cfg.urjalens.power_factor
    penalty_kw = kw * np.maximum(0, 1 / pf - 1 / pf_target) * pf
    kvar_step = float(frame.incomer_kvar.diff().abs().max())
    pf_mask = (pf < PF_ALERT) & (kw > 1)
    pf_params = {"pf_target": pf_target, "min_pf": round(float(np.nanmin(pf)), 3) if np.isfinite(pf).any() else None,
                 "kvar_step": round(kvar_step, 1), "billing_unit": tariff.billing_unit,
                 "pf_penalty_below": tariff.pf_penalty_below}
    if tariff.billing_unit == "kWh":
        # kWh billing: low PF costs nothing on the bill until the monthly PF is
        # below the tariff threshold; it still raises kVA, losses and heating.
        for day in day_labels[pf_mask].unique():
            today = day_labels == day
            day_pf = float(np.nansum(kw[today]) / np.nansum(kva[today])) if np.nansum(kva[today]) else np.nan
            energy_rs = float(np.nansum(kw[today] * rates[today]) * step)
            day_mask = pf_mask & today
            emit("power_factor", "apfc_stage", "incomer_kvar", penalty_kw, day_mask,
                 f"Power factor fell to {np.nanmin(pf[day_mask]):.2f}",
                 f"PF below {PF_ALERT:.2f}; target {pf_target:.3f}; largest kvar step {kvar_step:.0f}",
                 owner="electrical", minimum=PF_MIN_MIN, billing_only=True,
                 direct_cost=tariff.pf_penalty_rs(energy_rs, day_pf),
                 params={**pf_params, "day_pf": day_pf,
                         "basis": (f"kWh billing: PF has no charge until the monthly PF is below {tariff.pf_penalty_below:.2f}"
                                   " (then 1% of the energy charge per 0.01 below, an assumption); low PF still raises kVA and losses."
                                   if tariff.pf_penalty_below else "kWh billing without a PF rule.")})
    else:
        emit("power_factor", "apfc_stage", "incomer_kvar", penalty_kw, pf_mask,
             f"Power factor fell to {np.nanmin(pf):.2f}", f"PF below {PF_ALERT:.2f}; compare with {pf_target:.3f}; largest kvar step {kvar_step:.0f}",
             owner="electrical", minimum=PF_MIN_MIN, billing_only=True, params=pf_params)

    block_groups = pd.Series(kva, index=idx).resample(f"{cfg.tariff.md_interval_min}min")
    blocks = block_groups.mean().where(block_groups.count() == cfg.tariff.md_interval_min)
    limit = cfg.plant.contract_demand_kva * DEMAND_ALERT_SHARE
    floor = tariff.floor_kva(cfg.plant.contract_demand_kva)
    for day, values in blocks.groupby(blocks.index.normalize()):
        highest = float(values.max())
        if not np.isfinite(highest) or highest <= limit:
            continue
        stamp = values.idxmax()
        mask = (idx >= stamp) & (idx < stamp + pd.Timedelta(minutes=cfg.tariff.md_interval_min))
        # Another day's maximum still sets the bill after this spike is removed.
        history = readings.loc[(readings.index >= day.replace(day=1)) & (readings.index < day)]
        hist_blocks = apparent_kva(history).resample(f"{cfg.tariff.md_interval_min}min")
        daily_md = hist_blocks.mean().where(hist_blocks.count() == cfg.tariff.md_interval_min).resample("1D").max()
        day_ref = readings.loc[(readings.index >= day - pd.Timedelta(days=28)) & (readings.index < day)]
        ref_blocks = apparent_kva(day_ref).resample(f"{cfg.tariff.md_interval_min}min")
        fallback = ref_blocks.mean().where(ref_blocks.count() == cfg.tariff.md_interval_min).resample("1D").max().quantile(.95)
        other = float(daily_md.max()) if daily_md.notna().any() else float(fallback)
        if not np.isfinite(other):
            continue
        if day.day <= 7 and np.isfinite(fallback):
            other = max(other, float(fallback))
        # The bill uses max(MD, floor): kVA below the billing floor is free.
        comparator = max(other, floor)
        excess = max(0, highest - comparator)
        if excess <= 0:
            continue
        emit("max_demand", "coincident_starts", "incomer_kw", np.full(n, excess) * pf, mask,
             f"15-min demand reached {highest:.0f} kVA", f"Stagger starts to stay below {limit:.0f} kVA (90% of contract)",
             owner="electrical", minimum=1, billing_only=True,
             direct_cost=excess * tariff.demand_rs_per_kva_month,
             params={"max_kva": highest, "other_day_md_kva": other, "billable_floor_kva": floor,
                     "floor_share": tariff.demand_floor_share, "comparator_kva": comparator,
                     "avoidable_kva": excess, "risk_kva": excess, "label": "demand-charge risk if repeated",
                     "basis": ("Risk, not a saving: this block already set this month's recorded MD. Priced as (spike kVA - "
                               "max(highest other day's MD this billing month, billing floor)) x the monthly demand rate; "
                               "in the first week the other-day MD is at least the reference daily MD's 95th percentile.")})

    for day in (day_labels.unique() if _history_types is None or "anomaly" in _history_types else []):
        daily_idx = np.flatnonzero(day_labels == day)
        day_ref = (ref if reference is not None and len(day_labels.unique()) == 1 else
                   readings.loc[(readings.index >= day - pd.Timedelta(days=28)) & (readings.index < day)])
        if len(day_ref) < MIN_PROFILE_WEEKS * 7 * 1440:
            continue
        for channel in CHANNELS:
            if channel in ("furnace", "cooling", "compressor", "dust_collector"):
                # Signature/interlock/leak/condition rules own these channels.
                continue
            deviation, unusual = _profile_deviation(frame.iloc[daily_idx], day_ref, channel)
            mask = np.zeros(n, dtype=bool)
            mask[daily_idx] = unusual
            waste = np.zeros(n)
            waste[daily_idx] = np.maximum(0, deviation)
            emit("anomaly", f"{channel}_profile", channel, waste, mask,
                 f"{CHANNEL_LABELS[channel]} rose above its usual power", "Check the load and meter; above its weekly profile for 30 min",
                 confidence=ANOMALY_CONFIDENCE, minimum=ANOMALY_MIN_MIN, params={"robust_z_threshold": ANOMALY_Z})
    return findings


def rank_actions(findings: list[Finding], k: int = 3) -> list[Finding]:
    """Rank opportunity × confidence, keeping one action per physical root cause."""
    result, seen = [], set()
    if k <= 0:
        return result
    for finding in sorted(findings, key=lambda f: (-f.rs_per_month * f.confidence, f.id)):
        if finding.root_cause in seen:
            continue
        seen.add(finding.root_cause)
        result.append(finding)
        if len(result) == k:
            break
    return result


def group_findings(findings: list[dict]) -> list[dict]:
    """One card per root cause, ranked by value x confidence.

    The card shows the latest occurrence (title, evidence, status) with
    ``occurrences``, ``first_seen``, ``last_seen`` and ``group_ids``. Its
    ``rs_per_month`` is the largest member's estimate, never the sum: every
    occurrence already prices the same recurring cause.
    """
    groups: dict[str, list[dict]] = {}
    for f in findings:
        groups.setdefault(f.get("root_cause") or f["id"], []).append(f)
    cards = []
    for members in groups.values():
        members = sorted(members, key=lambda f: (f["evidence"][0]["start"] if f.get("evidence") else "", f["id"]))
        latest = members[-1]
        card = dict(latest)
        rs = max(float(f.get("rs_per_month") or 0) for f in members)
        days = [str(pd.Timestamp(f["evidence"][0]["start"]).date()) for f in members if f.get("evidence")]
        card.update(rs_per_month=rs, kwh_per_month=max(float(f.get("kwh_per_month") or 0) for f in members),
                    occurrences=len(members), first_seen=min(days) if days else None,
                    last_seen=max(days) if days else None, group_ids=[f["id"] for f in members],
                    occurrences_28d=(latest.get("params") or {}).get("occurrences_28d"),
                    kind=latest.get("kind", "opportunity"),
                    severity="critical" if rs >= CRITICAL_RS else ("warning" if rs >= WARNING_RS else "info"))
        cards.append(card)
    return sorted(cards, key=lambda c: (-c["rs_per_month"] * c.get("confidence", 1), c["id"]))


def group_totals(cards: list[dict], statuses=("open", "assigned")) -> dict:
    """Totals over distinct root causes: opportunities and risks kept apart."""
    selected = [c for c in cards if c.get("status", "open") in statuses]
    return {"opportunity_rs_per_month": sum(c["rs_per_month"] for c in selected if c.get("kind", "opportunity") == "opportunity"),
            "risk_rs_per_month": sum(c["rs_per_month"] for c in selected if c.get("kind") == "risk"),
            "root_causes": len(selected)}


def machine_health(readings: pd.DataFrame, cfg: PlantConfig, start: pd.Timestamp,
                   end: pd.Timestamp, *, reference: pd.DataFrame | None = None,
                   heats: pd.DataFrame | None = None) -> list[dict]:
    """Equipment condition only, compared with the preceding 28 calendar days.

    No tariff/cost findings are consumed. With no operator heat log in this public
    signature, same-grade kWh/t is unavailable unless matched heats are supplied.
    No-demand duty excludes isolation (zero kW) and missing measurements.
    """
    frame, ref = _window(readings, cfg, start, end, reference)
    result = []
    def add(channel, status, note, name, value, normal, unit, **extra):
        value = float(value) if pd.notna(value) else None
        normal = float(normal) if pd.notna(normal) else None
        trend = 100 * (value / normal - 1) if value is not None and normal else None
        result.append({"channel": channel, "label": CHANNEL_LABELS.get(channel, "Incomer / APFC"),
                       "status": status, "note": note, "metric": {"name": name, "value": value,
                       "reference": normal, "unit": unit, "trend_pct": trend, **extra}})
    def operating(r, channel):
        return r.loc[r[channel] > IDLE_MARGIN_KW, channel].median()
    def comp_stats(r):
        hour = r.index.hour + r.index.minute / 60
        a, b = [int(v.split(":")[0]) + int(v.split(":")[1])/60 for v in cfg.twin.lunch_break]
        no_demand = ((hour < cfg.plant.shift_start_hour) | (hour >= cfg.plant.shift_end_hour) |
                     (r.index.day_of_week == 6) | ((hour >= a) & (hour < b))) & (r.furnace < OFF_KW)
        powered = r.compressor > 1
        loaded = r.compressor > (cfg.loads.compressor_prod_air_kw + cfg.loads.compressor_unload_kw) / 2
        duty = loaded[no_demand & powered].mean() * 100
        transitions = loaded & ~loaded.shift(fill_value=False) & r.compressor.shift().notna()
        cycles = transitions.sum() / max(1/60, powered.sum()/60)
        return duty, cycles
    for channel in CHANNELS:
        if channel == "compressor":
            value, cycles = comp_stats(frame)
            normal, old_cycles = comp_stats(ref)
            delta = value - normal
            status = "warning" if pd.notna(delta) and delta >= 10 else "ok"
            add(channel, status, f"No-demand duty {value:.0f}% vs {normal:.0f}%; {cycles:.1f} cycles/h; check leaks" if status != "ok" else
                f"{cycles:.1f} cycles/h; no-demand duty {value:.0f}% vs {normal:.0f}%",
                "no_demand_loaded_duty", value, normal, "%", cycles_per_hour=float(cycles), reference_cycles_per_hour=float(old_cycles), duty_delta_pp=float(delta) if pd.notna(delta) else None)
        elif channel == "dust_collector":
            value, normal = operating(frame, channel), operating(ref, channel)
            trend = 100 * (value / normal - 1)
            status = "warning" if trend >= 7 else "ok"
            add(channel, status, f"Fan power +{trend:.0f}% vs 4-week normal; check filter bags" if status != "ok" else
                f"Fan {value:.1f} kW vs {normal:.1f} kW; normal operating load",
                "fan_operating_kw", value, normal, "kW")
        elif channel == "furnace":
            value = frame.loc[frame.furnace > cfg.plant.furnace_power_kw * MELT_ON_SHARE, "furnace"].median()
            normal = cfg.plant.furnace_power_kw
            status = "warning" if value < normal * .85 else "ok"
            grade_trends = {}
            if heats is not None and len(heats):
                valid = heats.loc[heats.tonnes.between(.5, 3) & heats.sec_kwh_per_t.notna()]
                current = valid.loc[(valid.start >= start) & (valid.start < end)].groupby("grade").sec_kwh_per_t.median()
                past = valid.loc[(valid.start >= pd.Timestamp(start) - pd.Timedelta(days=28)) & (valid.start < start)].groupby("grade").sec_kwh_per_t.median()
                for grade, sec in current.items():
                    before = past.get(grade, np.nan)
                    grade_trends[grade] = {"value": float(sec), "reference": float(before) if pd.notna(before) else None,
                                           "trend_pct": float((sec/before-1)*100) if pd.notna(before) and before else None}
                if any(v["trend_pct"] is not None and v["trend_pct"] > 10 for v in grade_trends.values()):
                    status = "warning"
            note = f"Melt {value:.0f}/{normal:.0f} kW; grade SEC needs matched tonnes"
            if grade_trends:
                peak_trend = max((v["trend_pct"] for v in grade_trends.values() if v["trend_pct"] is not None), default=0)
                note = f"Melt {value:.0f}/{normal:.0f} kW; same-grade SEC trend {peak_trend:+.1f}%"
            add(channel, status, note, "achieved_melt_kw", value, normal, "kW", grade_sec_kwh_per_t=grade_trends or None,
                grade_sec_basis="Matched plausible tonnes only; grade median kWh/t versus preceding 28 days, without a cold-start correction.")
        elif channel == "cooling":
            def runtime(r):
                # Allowed span includes between-heat circulation and after-run.
                active = r.furnace >= OFF_KW
                allowed = active.rolling(int(cfg.urjalens.cooling_after_run_h * 60) + 1, min_periods=1).max() > 0
                valid = r.cooling.notna() & r.furnace.notna()
                excess = ((r.cooling > IDLE_MARGIN_KW) & ~allowed & valid).sum() / 60
                return (r.cooling > IDLE_MARGIN_KW).sum()/60, active.sum()/60, excess
            pump_h, furnace_h, extra_h = runtime(frame)
            status = "warning" if extra_h > .5 else "ok"
            add(channel, status, f"Pump {pump_h:.1f} h; furnace {furnace_h:.1f} h; excess {extra_h:.1f} h",
                "pump_runtime", pump_h, furnace_h + cfg.urjalens.cooling_after_run_h, "h", furnace_hours=furnace_h, excess_runtime_h=extra_h)
        else:
            # Comparable operating-load median plus an off-hours profile check.
            value, normal = operating(frame, channel), operating(ref, channel)
            if len(ref) >= MIN_PROFILE_WEEKS * 7 * 1440:
                _, unusual = _profile_deviation(frame, ref, channel)
                unusual_min = sum(b - a for a, b in _runs(unusual, ANOMALY_MIN_MIN))
            else:
                unusual_min = 0
            status = "warning" if unusual_min >= ANOMALY_MIN_MIN else "ok"
            note = f"{value:.1f} kW vs {normal:.1f}; {unusual_min} unusual weekly-profile min"
            if pd.isna(value):
                note = f"No operating sample; {unusual_min} unusual weekly-profile min"
            add(channel, status, note, "time_of_week_operating_kw", value, normal, "kW")
    kva = apparent_kva(frame)
    pf = frame.incomer_kw.sum() / kva.sum() if kva.sum() else np.nan
    normal_kva = apparent_kva(ref)
    normal_pf = ref.incomer_kw.sum() / normal_kva.sum() if normal_kva.sum() else np.nan
    # kvar/kW removes ordinary active-load changes before measuring APFC steps.
    ratio = frame.incomer_kvar / frame.incomer_kw.where(frame.incomer_kw > 20)
    step = ratio.resample("15min").median().diff().abs().max()
    step_kvar = step * frame.incomer_kw.median()
    add("incomer", "warning" if pf < PF_ALERT else "ok",
        f"PF {pf:.3f} vs {normal_pf:.3f}; normalised kvar step {step_kvar:.0f}",
        "power_factor", pf, normal_pf, "PF", kvar_step=float(step_kvar) if pd.notna(step_kvar) else None)
    return result


def score_machine_health(health_by_day: dict, events: pd.DataFrame) -> dict:
    """Score degradation truth via condition warnings, with channel and overlap."""
    result = {}
    for event in events.itertuples(index=False):
        if event.detective not in ("compressor_health", "dust_collector_health"):
            continue
        detected = any(pd.Timestamp(day) < event.end and pd.Timestamp(day) + pd.Timedelta(days=1) > event.start and
                       any(h["channel"] == event.channel and h["status"] in ("warning", "critical") for h in items)
                       for day, items in health_by_day.items())
        counts = result.setdefault(event.type, {"total": 0, "detected": 0})
        counts["total"] += 1
        counts["detected"] += int(detected)
    for counts in result.values():
        counts["rate"] = counts["detected"] / counts["total"]
    return result


def score_detectives(findings: list[Finding], events: pd.DataFrame) -> dict:
    """Event recall requires the expected rule, matching channel and time overlap."""
    result = {}
    for event in events.itertuples(index=False):
        if event.detective in ("compressor_health", "dust_collector_health"):
            continue
        detected = any(f.detective == event.detective and any(
            e.channel == event.channel and pd.Timestamp(e.start) < event.end and pd.Timestamp(e.end) > event.start
            for e in f.evidence) for f in findings)
        counts = result.setdefault(event.type, {"total": 0, "detected": 0})
        counts["total"] += 1
        counts["detected"] += int(detected)
    result["overall"] = {"total": sum(v["total"] for v in result.values()),
                         "detected": sum(v["detected"] for v in result.values())}
    for counts in result.values():
        counts["rate"] = counts["detected"] / counts["total"] if counts["total"] else 1.0
    return result
