"""Eight auditable waste rules, with timestamped evidence and ToD kVAh pricing."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .aggregate import apparent_kva, interpolate_short_gaps
from .config import CHANNELS, CHANNEL_LABELS, PlantConfig
from .heats import HOLD_CEILING_SHARE, MELT_ON_SHARE, OFF_KW, SPLIT_SEC_RATIO
from .model import Evidence, Finding
from .tariff import _step_hours, band_mask, rate_rs_per_unit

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
# The peak-melting detective compares the observed day with a flat-profile MILP on
# its own 10-minute grid (independent of the planner's slot size) and plans the
# day's moulds for the heats actually poured.
PEAK_PLAN_SLOT_MIN = 10
PEAK_QUESTION_MIN_RS = 500.0
MIN_PEAK_CUT_MIN = 15
LEAK_PROXY_LABEL = "electrical proxy (no airflow measured)"


def hold_thresholds(cfg: PlantConfig) -> dict:
    """The two hold thresholds, labelled by purpose (they differ on purpose)."""
    target = cfg.twin.hold_median_min_after
    inbox = target * HOLD_ALERT_MULTIPLE
    return {"flag_min": cfg.heat_targets.long_hold_min, "flag_purpose": cfg.heat_targets.long_hold_purpose,
            "inbox_trigger_min": inbox, "practice_hold_min": target,
            "inbox_purpose": (f"Action-inbox trigger: terminal hold of at least {inbox:g} min "
                              f"({HOLD_ALERT_MULTIPLE:g} x the {target:g}-min practice hold); energy after "
                              f"the first {target:g} min is priced")}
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


def peak_question(plan: dict) -> tuple[str, str, dict]:
    """(title, question, template params) for heats that ran in peak hours.

    The meter shows when a heat ran, never why, and a simplified whole-day plan
    often differs from what a single heat can do under the full constraints. So
    the question omits exact times and per-heat amounts, asks whether the
    sequence could move, and puts the whole-day plan difference in no total.
    """
    moved = plan["moved_heats"]
    numbers = [str(m["heat_no"]) for m in moved]
    if len(moved) == 1:
        who = f"Heat {numbers[0]}"
    elif len(moved) <= 3:
        who = f"Heats {', '.join(numbers[:-1])} and {numbers[-1]}"
    else:
        who = f"{len(moved)} heats"
    amount = rupees(plan["avoidable_rs"])
    directions = {m["earlier"] for m in moved}
    direction = {frozenset({True}): "earlier", frozenset({False}): "later"}.get(frozenset(directions), "both")
    if direction == "earlier":
        text = f"Move sequence earlier? Simplified whole-day plan: about {amount} less. Check moulds and furnace."
    elif direction == "later":
        text = f"Move sequence later? Simplified whole-day plan: about {amount} less. Check moulds and furnace."
    else:
        text = f"Move sequence off peak? Simplified whole-day plan: about {amount} less. Check moulds and furnace."
    params = {"question": text, "heat_list": ", ".join(numbers), "direction": direction}
    return f"{who} ran in peak hours", f"{who} ran in peak hours. {text}", params


def _peak_plan(cfg, day, heats, frame):
    from .scheduler import inputs_from_config, optimise
    # Suppress pricing when a long outage or omitted partial heat prevents an
    # apples-to-apples count/energy comparison with the scheduler.
    if frame.furnace.isna().any() or not np.isclose(frame.furnace.sum()/60, heats.kwh.sum(), rtol=.02):
        return None
    # Mean energy is inferred only from complete meter signatures, never truth.
    energy = float(heats.kwh.mean())
    cycle_min = float((heats.end - heats.start).dt.total_seconds().mean()/60 + np.mean(cfg.twin.tap_off_min_range))
    slot_min = PEAK_PLAN_SLOT_MIN
    heat_slots = int(np.ceil(cycle_min / slot_min))
    key = (repr(cfg), day, energy, heat_slots, pd.util.hash_pandas_object(frame).sum())
    if key not in _PLAN_CACHE:
        inp = inputs_from_config(cfg, day.date(), n_heats=len(heats), kwh_per_heat=energy, heat_slots=heat_slots,
                                 slot_minutes=slot_min, mould_sets_per_hour=None,
                                 base_load_kw=np.zeros((cfg.plant.shift_end_hour - cfg.plant.shift_start_hour) * 60 // slot_min))
        # Use measured non-furnace slot means in the same horizon and measured PF.
        horizon = pd.date_range(day + pd.Timedelta(hours=inp.horizon_start_hour), periods=len(inp.base_load_kw), freq=f"{inp.slot_minutes}min")
        base = (frame.incomer_kw - frame.furnace).resample(f"{inp.slot_minutes}min").mean().reindex(horizon)
        if base.isna().any():
            return None
        inp.base_load_kw = base.to_numpy()
        inp.power_factor = float(frame.incomer_kw.sum() / apparent_kva(frame).sum())
        # No floor limit: the meter does not show mould stock, so do not invent one.
        # The plan still paces moulds (opening sets, then an even supply), which can
        # only make the amount in the question smaller.
        inp.buffer_max = float(inp.mould_stock0 + len(heats) + 1)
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
    heat_span = pd.Timedelta(minutes=inp.heat_slots * inp.slot_minutes)
    peak_required = any(band_mask(pd.date_range(b, b + heat_span, freq="5min", inclusive="left"), cfg.tariff).any()
                        for b in optimal_starts)
    # Match heats to planned starts in order: which heats spend less time in peak hours?
    def peak_min(a, b):
        return int(band_mask(pd.date_range(a, b, freq="1min", inclusive="left"), cfg.tariff).sum())
    ordered = heats.sort_values("start")
    pairs = [(n, pd.Timestamp(h.start), b, peak_min(h.start, h.end) - peak_min(b, b + heat_span))
             for n, (h, b) in enumerate(zip(ordered.itertuples(index=False), optimal_starts), 1)]
    # Name heats whose planned start is mostly outside peak hours; failing that, any that gain.
    span_min = heat_span.total_seconds() / 60
    gains = [p for p in pairs if p[3] > 0]
    changed = [p for p in gains if p[3] >= MIN_PEAK_CUT_MIN and peak_min(p[2], p[2] + heat_span) <= span_min / 2] or gains
    return {"avoidable_rs": max(0, actual - optimum), "actual_furnace_cost_rs": actual,
            "moved_heats": [{"heat_no": n, "ran_at": a.strftime("%H:%M"), "could_run_at": b.strftime("%H:%M"),
                             "earlier": bool(b < a), "peak_min_avoided": cut} for n, a, b, cut in changed],
            "optimal_furnace_cost_rs": optimum, "heats_to_move": len(changed),
            "n_heats": len(heats), "mean_heat_kwh": energy, "cycle_min": cycle_min,
            "heat_slots": heat_slots, "slot_minutes": inp.slot_minutes,
            "optimal_starts": result.starts, "peak_required": peak_required,
            "plan_times_note": "Diagnostic starts from the simplified averaged-cycle whole-day plan; not verified single-heat feasible moves.",
            "basis": "A question, not a saving: the meter cannot see when moulds were ready. The amount is the observed furnace energy cost minus the proven MILP optimum of a simplified whole-day plan for the same heat count, mean detected kWh, measured base load and PF. Exact single-heat times are omitted from the question because other heats share the single supply. " +
                     ("The optimum still occupies peak hours; only the remaining difference is counted." if peak_required else "The feasible optimum finishes before peak.") +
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
                   _rules(source, heats, cfg, lo, end, _history_types={f.detective for f in visible if f.kind != "question"}))
    for finding in visible:
        if finding.kind == "question":
            continue                      # nothing to project until the plant answers
        day = pd.Timestamp(finding.evidence[0].start).normalize()
        history = [f for f in occurrences if f.detective == finding.detective and f.root_cause == finding.root_cause
                   and day - pd.Timedelta(days=27) <= pd.Timestamp(f.evidence[0].start).normalize() <= day]
        count = len({pd.Timestamp(f.evidence[0].start).date() for f in history})
        mean_cost = float(np.mean([f.params["rs_per_occurrence"] for f in history])) if history else finding.params["rs_per_occurrence"]
        monthly = mean_cost * max(1, count) * MONTH_DAYS / REFERENCE_DAYS
        basis = finding.params["basis"]
        monthly_basis = finding.params.get("pricing") == "monthly"
        if finding.detective == "max_demand" or monthly_basis:
            # Demand risk and the kWh-billing PF charge are already monthly figures.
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
        if finding.detective != "max_demand" and not monthly_basis:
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
             billing_only=False, evidence_for=None, direct_cost_for=None, params_for=None):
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
                text, heat_id, meta = (detail, None, {}) if evidence_for is None else evidence_for(a, b)
                evidence.append(Evidence(idx[a].isoformat(), finish.isoformat(), channel,
                    None if billing_only else float(waste[a:b].sum() * step), text, heat_id=heat_id, meta=meta))
            energy = float(waste[accepted].sum() * step)
            cost_day = float((waste[accepted] * unit[accepted] * rates[accepted]).sum() * step)
            if direct_cost_for is not None:
                direct_cost = direct_cost_for(day)
            if params_for is not None:
                params = {**(params or {}), **params_for(day)}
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
                    month_pf = values.get("month_pf")
                    pf_text = f"month PF {month_pf:.2f}" if month_pf is not None and np.isfinite(month_pf) else "month PF n/a"
                    text = (f"{rupees(monthly)}/month at {pf_text}; no TN charge until PF < {tariff.pf_penalty_below:.2f}; "
                            f"raises kVA and losses \u00b7 {action}"
                            if tariff.pf_penalty_below else f"{rupees(monthly)}/month \u00b7 {action}")
            kind = {"max_demand": "risk", "peak_melting": "question"}.get(detective, "opportunity")
            if kind == "question":
                text = action
            values["kind"] = kind
            findings.append(Finding(id=f"{detective}:{root}:{first.date()}", detective=detective,
                severity="critical" if monthly >= CRITICAL_RS else ("warning" if monthly >= WARNING_RS else "info"),
                title=fact_title.format(start=first.strftime("%H:%M"), end=last.strftime("%H:%M")), body=text,
                key=f"finding.{root}", params=values, root_cause=root, channel=channel,
                rs_per_month=monthly, kwh_per_month=0.0 if billing_only else energy,
                confidence=confidence, owner_role=owner, evidence=evidence, provenance="simulated", kind=kind,
                to_confirm_rs=float(values.get("to_confirm_rs", 0.0))))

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
                 priced, f"Air-leak proxy: about {leak_share:.0%} of compressor load",
                 f"No-demand/shift index {index:.2f}; leaks about {leak_share:.0%} ({LEAK_PROXY_LABEL}), priced in shift only",
                 params={"leak_index": round(index, 3), "leak_pct": round(leak_share * 100, 1), "leak_kw": leak_kw,
                         "measurement": LEAK_PROXY_LABEL,
                         "basis": (f"Leak kW = mean no-demand compressor kW minus unload kW: an {LEAK_PROXY_LABEL}. "
                                   "Priced at the observed ToD rate during production-shift minutes only; night idle "
                                   "running belongs to the off-shift finding. A leak survey confirms it.")})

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
    thresholds = hold_thresholds(cfg)
    target_hold = thresholds["practice_hold_min"]
    holding_waste = np.zeros(n)
    hold_windows = []
    practice = cfg.heat_targets.practice_sec_kwh_per_t
    for heat in selected.itertuples(index=False):
        if heat.hold_min < thresholds["inbox_trigger_min"]:
            continue
        signature = readings.furnace.loc[heat.melt_end:heat.end]
        holding = (signature >= OFF_KW) & (signature <= cfg.plant.furnace_power_kw * HOLD_CEILING_SHARE)
        excess = holding & (holding.cumsum() * step_min > target_hold)
        mask = excess.reindex(idx, fill_value=False).to_numpy()
        holding_waste[mask] = furnace[mask]
        grade = getattr(heat, "grade", None)
        sec = getattr(heat, "sec_kwh_per_t", np.nan)
        sec = float(sec) if sec is not None and pd.notna(sec) else None
        target = practice.get(grade) if isinstance(grade, str) else None
        hold_windows.append((pd.Timestamp(heat.melt_end), pd.Timestamp(heat.end), {
            "heat_id": str(heat.heat_id), "grade": grade if isinstance(grade, str) else None,
            "hold_min": float(heat.hold_min), "practice_hold_min": target_hold,
            "heat_kwh": float(heat.kwh), "sec_kwh_per_t": sec, "practice_target_kwh_per_t": target,
            "comparison": "this heat's own SEC vs its grade practice target"}))

    def hold_evidence(a, b):
        stamp = idx[a]
        for lo_t, hi_t, meta in hold_windows:
            if lo_t <= stamp < hi_t:
                sec_text = (f"; {meta['sec_kwh_per_t']:.0f} kWh/t vs {meta['grade']} practice target "
                            f"{meta['practice_target_kwh_per_t']:.0f}" if meta["sec_kwh_per_t"] is not None
                            and meta["practice_target_kwh_per_t"] else "; SEC needs a logged tonnage")
                return (f"Heat {meta['heat_id']}: hold {meta['hold_min']:g} min vs {target_hold:g} min practice{sec_text}",
                        meta["heat_id"], dict(meta))
        return f"Target hold {target_hold:g} min", None, {}
    # SEC is diagnostic context, never used to manufacture an unmetered saving.
    # Period averages are a separate summary, not the evidence comparator.
    valid = selected.dropna(subset=["grade", "sec_kwh_per_t"]) if len(selected) else selected
    period_summary = None
    if len(valid):
        first_ids = set(heats.sort_values("start").groupby(pd.DatetimeIndex(heats.sort_values("start").start).date).head(1).heat_id)
        benchmarks = [cfg.twin.melt_kwh_per_t.get(h.grade, np.nan) * (1 + (cfg.twin.cold_start_penalty if h.heat_id in first_ids else 0)) for h in valid.itertuples()]
        period_summary = {"heats": int(len(valid)), "matched_sec_mean_kwh_per_t": float(valid.sec_kwh_per_t.mean()),
                          "melt_benchmark_mean_kwh_per_t": float(np.mean(benchmarks)),
                          "note": "Window averages across all matched heats (first-heat cold start included); not the evidence comparator."}
    max_hold = float(selected.hold_min.max()) if len(selected) else 0.0
    emit("furnace_holding", "furnace_holding", "furnace", holding_waste, holding_waste > 0,
         f"Furnace holding reached {max_hold:g} min", f"Target hold {target_hold:g} min",
         owner="production", minimum=1, evidence_for=hold_evidence,
         params_for=lambda day: {"heats": [meta for lo_t, _, meta in hold_windows
                                           if (lo_t.tz_convert(idx.tz) if lo_t.tzinfo else lo_t.tz_localize(idx.tz)).normalize() == day]},
         params={"target_hold_min": target_hold, "max_hold_min": max_hold,
                 "alert_hold_min": thresholds["inbox_trigger_min"], "flag_hold_min": thresholds["flag_min"],
                 "thresholds": thresholds, "period_summary": period_summary,
                 "basis": (f"{thresholds['inbox_purpose']}. {thresholds['flag_purpose']}. Measured holding energy after "
                           f"the first {target_hold:g} min is priced at observed ToD and PF. Charging dips before the "
                           "final melt end are excluded.")})

    for day in (day_labels.unique() if _history_types is None or "peak_melting" in _history_types else []):
        daily_heats = selected.loc[(selected.start >= day) & (selected.start < day + pd.Timedelta(days=1))]
        if not len(daily_heats):
            continue
        daily = day_labels == day
        plan = _peak_plan(cfg, day, daily_heats, frame.loc[daily])
        if plan is None or plan["avoidable_rs"] < PEAK_QUESTION_MIN_RS or not plan["moved_heats"]:
            continue
        peak_mask = daily & band_mask(idx, tariff, "peak") & (furnace > cfg.plant.furnace_power_kw * MELT_ON_SHARE)
        if not peak_mask.any():
            continue
        title, detail, question = peak_question(plan)
        # Rs 0 everywhere a total could read it; the amount waits in to_confirm_rs.
        emit("peak_melting", "peak_melting", "furnace", np.maximum(0, furnace), peak_mask, title, detail,
             owner="production", minimum=1, billing_only=True,
             params={**plan, **question, "cost_override": 0.0, "to_confirm_rs": plan["avoidable_rs"],
                     "to_confirm_text": rupees(plan["avoidable_rs"])})

    pf_target = cfg.urjalens.power_factor
    penalty_kw = kw * np.maximum(0, 1 / pf - 1 / pf_target) * pf
    kvar_step = float(frame.incomer_kvar.diff().abs().max())
    pf_mask = (pf < PF_ALERT) & (kw > 1)
    pf_params = {"pf_target": pf_target, "min_pf": round(float(np.nanmin(pf)), 3) if np.isfinite(pf).any() else None,
                 "kvar_step": round(kvar_step, 1), "billing_unit": tariff.billing_unit,
                 "pf_penalty_below": tariff.pf_penalty_below}
    if tariff.billing_unit == "kWh":
        # kWh billing: PF compensation is a MONTHLY charge on the month's average PF
        # and consumption charges (T.O. 7 of 2026 para 3.1.1.6). Each finding is
        # priced as the month's projected PF charge if the month-to-date PF holds;
        # a dip that leaves the monthly PF at or above the threshold is Rs 0
        # information. Low PF still raises kVA, losses and heating.
        full_kva = apparent_kva(readings)
        full_rates = rate_rs_per_unit(readings.index, tariff)
        local = readings.index.tz_convert(cfg.plant.timezone) if readings.index.tz is not None else readings.index

        def month_pf(day):
            month_start = day.replace(day=1)
            sel = np.asarray((local >= month_start) & (local < day + pd.Timedelta(days=1)))
            mkw = readings.incomer_kw.to_numpy()[sel]
            mkva = full_kva.to_numpy()[sel]
            ok = np.isfinite(mkw) & np.isfinite(mkva)
            kwh_m, kvah_m = float(mkw[ok].sum() * step), float(mkva[ok].sum() * step)
            energy_m = float((mkw[ok] * full_rates[sel][ok]).sum() * step)
            elapsed = (day - month_start).days + 1
            days_in_month = int(day.days_in_month)
            pf_m = kwh_m / kvah_m if kvah_m else float("nan")
            projected = energy_m * days_in_month / elapsed
            share = tariff.pf_penalty_share(pf_m)
            return {"month_pf": pf_m, "month_to_date_days": elapsed, "days_in_month": days_in_month,
                    "month_energy_rs_to_date": energy_m, "projected_month_energy_rs": projected,
                    "pf_penalty_share": share, "projected_pf_charge_rs": projected * share, "pricing": "monthly"}
        cache_month: dict = {}

        def month_info(day):
            if day not in cache_month:
                cache_month[day] = month_pf(day)
            return cache_month[day]
        for day in day_labels[pf_mask].unique():
            today = day_labels == day
            day_pf = float(np.nansum(kw[today]) / np.nansum(kva[today])) if np.nansum(kva[today]) else np.nan
            day_mask = pf_mask & today
            emit("power_factor", "apfc_stage", "incomer_kvar", penalty_kw, day_mask,
                 f"Power factor fell to {np.nanmin(pf[day_mask]):.2f}",
                 f"PF below {PF_ALERT:.2f}; target {pf_target:.3f}; largest kvar step {kvar_step:.0f}",
                 owner="electrical", minimum=PF_MIN_MIN, billing_only=True,
                 direct_cost_for=lambda d: month_info(d)["projected_pf_charge_rs"],
                 params_for=month_info,
                 params={**pf_params, "day_pf": day_pf,
                         "basis": (f"kWh billing, monthly basis: PF compensation applies only when the month's average PF is "
                                   f"below {tariff.pf_penalty_below:.2f} (para 3.1.1.6 tiers: 1% per 0.01 down to 0.85, 1.5% "
                                   "per 0.01 from 0.90 below 0.85, 2% below 0.75). Priced as the projected monthly charge if "
                                   "the month-to-date PF holds; Rs 0 means information only. Low PF still raises kVA and losses."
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
        # Without the spike the day's own next-highest complete block still counts.
        same_day = values.drop(stamp).dropna()
        same_day_other = float(same_day.max()) if len(same_day) else 0.0
        # The bill uses max(MD, floor): kVA below the billing floor is free.
        comparator = max(other, same_day_other, floor)
        excess = max(0, highest - comparator)
        if excess <= 0:
            continue
        emit("max_demand", "coincident_starts", "incomer_kw", np.full(n, excess) * pf, mask,
             f"15-min demand reached {highest:.0f} kVA", f"Stagger starts to stay below {limit:.0f} kVA (90% of contract)",
             owner="electrical", minimum=1, billing_only=True,
             direct_cost=excess * tariff.demand_rs_per_kva_month,
             params={"max_kva": highest, "other_day_md_kva": other, "same_day_other_block_kva": same_day_other,
                     "billable_floor_kva": floor,
                     "floor_share": tariff.demand_floor_share, "comparator_kva": comparator,
                     "avoidable_kva": excess, "risk_kva": excess, "label": "demand-charge risk if repeated",
                     "basis": ("Risk, not a saving: this block already set this month's recorded MD. Priced as (spike kVA - "
                               "max(highest other day's MD this billing month, the same day's next-highest complete "
                               "15-min block, billing floor)) x the monthly demand rate; in the first week the other-day "
                               "MD is at least the reference daily MD's 95th percentile.")})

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

    The card shows the latest occurrence (title, evidence, status, params) with
    ``occurrences``, ``first_seen``, ``last_seen`` and ``group_ids``. Its
    ``rs_per_month`` is the latest occurrence's fixed trailing-28-day estimate,
    never the sum or the largest member, so the 24 h and 30 d views show the same
    price and the price, reason text and params come from one occurrence.
    """
    groups: dict[str, list[dict]] = {}
    for f in findings:
        groups.setdefault(f.get("root_cause") or f["id"], []).append(f)
    cards = []
    for members in groups.values():
        members = sorted(members, key=lambda f: (f["evidence"][0]["start"] if f.get("evidence") else "", f["id"]))
        latest = members[-1]
        card = dict(latest)
        rs = float(latest.get("rs_per_month") or 0)
        days = [str(pd.Timestamp(f["evidence"][0]["start"]).date()) for f in members if f.get("evidence")]
        card.update(rs_per_month=rs, kwh_per_month=float(latest.get("kwh_per_month") or 0),
                    price_basis="latest occurrence's trailing 28-day estimate",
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
    opportunities = [c for c in selected if c.get("kind", "opportunity") == "opportunity" and c["rs_per_month"] > 0]
    information = [c for c in selected if c.get("kind", "opportunity") == "opportunity" and not c["rs_per_month"] > 0]
    risks = [c for c in selected if c.get("kind") == "risk"]
    questions = [c for c in selected if c.get("kind") == "question"]
    n = len(opportunities)
    return {"opportunity_rs_per_month": sum(c["rs_per_month"] for c in opportunities),
            "risk_rs_per_month": sum(c["rs_per_month"] for c in risks),
            "root_causes": len(selected), "opportunity_root_causes": n,
            "risk_root_causes": len(risks), "information_items": len(information),
            # Asked, not claimed: the latest day's amount per question, in no other total.
            "questions": len(questions), "to_confirm_rs": sum(float(c.get("to_confirm_rs") or 0) for c in questions),
            "text": (f"{n} opportunity root cause{'s' if n != 1 else ''}"
                     + (f", {len(risks)} risk{'s' if len(risks) != 1 else ''}" if risks else "")
                     + (f", {len(information)} Rs 0 information item{'s' if len(information) != 1 else ''}"
                        if information else "")
                     + (f", {len(questions)} question{'s' if len(questions) != 1 else ''} to confirm" if questions else ""))}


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
                valid = heats.loc[heats.tonnes.between(.5, 3) & heats.sec_kwh_per_t.notna()].copy()
                if len(valid):
                    bench = valid.grade.map(cfg.twin.melt_kwh_per_t)
                    suspect = (valid.sec_kwh_per_t > cfg.heat_targets.merged_sec_ratio * bench) | (valid.sec_kwh_per_t < SPLIT_SEC_RATIO * bench)
                    valid = valid.loc[~suspect.fillna(False)]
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
