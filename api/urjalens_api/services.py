"""Engine-to-contract adapters. No HTTP or global mutable application state."""
from dataclasses import asdict, fields, replace
from datetime import timedelta
from hashlib import sha256
import json
import numpy as np
import pandas as pd
from urjalens import aggregate, annual, carbon, detectives, heats as heat_engine, mv, renewables, scheduler, twin
from urjalens.config import ALL_COLUMNS, CHANNELS, CHANNEL_LABELS, DEFAULT, round1_config
from urjalens.heats import heat_flags
from urjalens.store import session_key
from urjalens.tariff import band_mask, monthly_bill, rate_rs_per_unit, tod_band, tod_multiplier
from .demo import TZ, gated_mv_fit
from .jsonsafe import jsonsafe
from .settings import ROOT

DEFAULT_SESSION = "demo-public"


def points(frame):
    return jsonsafe(frame.rename_axis("ts").reset_index().to_dict("records"))


def visible_heats(s, now):
    h = s.heats.loc[s.heats.end <= now].copy()
    # A log written after the replay clock cannot reveal a grade or tonnage yet.
    future = s.dataset.heat_log.loc[s.dataset.heat_log.logged_at > now, ["date", "heat_no"]]
    if len(future):
        unavailable = set(zip(future.date, future.heat_no))
        mask = [(r.start.date(), r.heat_no) in unavailable for r in h.itertuples()]
        h.loc[mask, ["heat_no", "grade", "tonnes", "sec_kwh_per_t"]] = None
    return h


def readings(s, now, start=None):
    r = s.dataset.readings
    return r.loc[(r.index < now) & (r.index >= (start if start is not None else r.index[0]))]


def daily_visible(s, now):
    def build():
        full = s.daily.loc[s.daily.date < now.date()]
        log = s.dataset.heat_log
        log = log.loc[log.logged_at <= now] if "logged_at" in log else log
        today = aggregate.daily_summary(readings(s, now, now.normalize()), visible_heats(s, now), s.dataset.phases, s.cfg, heat_log=log)
        return pd.concat([full, today], ignore_index=True)
    return s.cached(("daily", now), build)


def band_label(name, multiplier):
    return "Normal" if name == "normal" and multiplier == 1 else f"{name.capitalize()} \u00d7{multiplier:.2f}"


def pf_assumption(cfg):
    """The one power-factor assumption for kW <-> kVA conversions (contract demand
    line, scheduler demand limit): the after-practice PF ``cfg.urjalens.power_factor``."""
    pf = cfg.urjalens.power_factor
    return dict(power_factor=pf, contract_demand_kw=cfg.plant.contract_demand_kva * pf,
                basis=f"Contract demand {cfg.plant.contract_demand_kva:,.0f} kVA x assumed PF {pf:.3f} (after-practice PF; the scheduler uses the same value)")


def tariff_block(cfg):
    t, cd = cfg.tariff, cfg.plant.contract_demand_kva
    tiers = [dict(pf_at_or_above=float(low), rs_share_per_point=float(rate)) for low, rate in (t.pf_penalty_tiers or ())]
    return dict(name=t.name, billing_unit=t.billing_unit, energy_rs_per_unit=t.energy_rs_per_unit,
                energy_rs_per_kvah=t.energy_rs_per_unit, demand_rs_per_kva_month=t.demand_rs_per_kva_month,
                demand_floor_share=t.demand_floor_share, demand_floor_kva=t.floor_kva(cd),
                pf_penalty_below=t.pf_penalty_below, pf_penalty_tiers=tiers,
                pf_rule=(f"Whole deficit below {t.pf_penalty_below:.2f} charged at its band's rate: "
                         + "; ".join((f"PF from {x['pf_at_or_above']:.2f}" if x["pf_at_or_above"] > 0 else "lower PF")
                                     + f" {x['rs_share_per_point']:.1%} per 0.01" for x in tiers)
                         + ". Applied to the energy (consumption) charge; confirm on the plant bill."
                         if tiers and t.pf_penalty_below else None),
                green_energy_premium_share=t.green_energy_premium_share, status=t.status,
                md_interval_min=t.md_interval_min, source=t.source, note=t.note,
                bands=[dict(band=b, start_hour=a, end_hour=z, multiplier=m, label=band_label(b, m), provenance="assumption")
                       for b, a, z, m in t.bands], provenance="assumption")


def plant(s):
    p = s.cfg.plant
    return dict(name=p.name, city=p.city, state=p.state, description=p.description, timezone=p.timezone,
        channels=[dict(id=c, label=CHANNEL_LABELS.get(c, c.replace("_", " ").title()), rated_kw=p.furnace_power_kw if c == "furnace" else None, provenance="assumption") for c in ALL_COLUMNS],
        tariff=tariff_block(s.cfg),
        contract_demand_kva=p.contract_demand_kva, shift=dict(start_hour=p.shift_start_hour, end_hour=p.shift_end_hour, provenance="assumption"),
        languages=p.languages, furnace=dict(power_kw=p.furnace_power_kw, power_supplies=p.furnace_power_supplies, tonnes_per_heat=p.tonnes_per_heat, provenance="assumption"),
        casting_yield=p.casting_yield, pf_assumption=dict(pf_assumption(s.cfg), provenance="assumption"), provenance="assumption")


def bands(day, cfg):
    origin = pd.Timestamp(day, tz=TZ)
    return [dict(start=(origin + pd.Timedelta(hours=a)).isoformat(), end=(origin + pd.Timedelta(hours=z)).isoformat(),
                 band=b, multiplier=m, label=band_label(b, m), provenance="assumption") for b, a, z, m in cfg.tariff.bands]


# ---------------------------------------------------------------- actions

def findings(s, now, window="24h", session=DEFAULT_SESSION):
    start = now.normalize() if window == "today" else now - pd.Timedelta(days={"24h": 1, "7d": 7, "30d": 30}[window])
    start = max(start, s.dataset.readings.index[0])
    if start >= now:
        return []
    raw = s.cached(("findings", now, window), lambda: detectives.run_detectives(readings(s, now), visible_heats(s, now), s.cfg, start, now))
    states = s.store.action_states(session)
    result = []
    for f in raw:
        d = f.to_dict()
        state = states.get(f.id, {})
        d.update(status=state.get("status", "open"), assignee=state.get("assignee"))
        result.append(d)
    return sorted(result, key=lambda f: f["rs_per_month"] * f["confidence"], reverse=True)


def ranked(s, now, k=3, session=DEFAULT_SESSION):
    result, roots = [], set()
    for f in findings(s, now, session=session):
        if f["status"] in ("open", "assigned") and f["root_cause"] not in roots:
            result.append(f)
            roots.add(f["root_cause"])
        if len(result) >= k:
            break
    return result


def actions(s, now, status="open,assigned", window="24h", session=DEFAULT_SESSION):
    cards = detectives.group_findings(findings(s, now, window, session))
    wanted = status.split(",")
    open_t = detectives.group_totals(cards, ("open", "assigned"))
    done_t = detectives.group_totals(cards, ("done",))
    return dict(actions=[c for c in cards if c["status"] in wanted],
        totals=dict(open_rs_per_month=open_t["opportunity_rs_per_month"], risk_rs_per_month=open_t["risk_rs_per_month"],
                    done_rs_per_month=done_t["opportunity_rs_per_month"],
                    # R2-D12: opportunity root causes are counted apart from risks and Rs 0 information items.
                    open_root_causes=open_t["opportunity_root_causes"], opportunity_root_causes=open_t["opportunity_root_causes"],
                    risk_root_causes=open_t["risk_root_causes"], information_items=open_t["information_items"],
                    questions=open_t["questions"], to_confirm_rs=open_t["to_confirm_rs"],
                    open_cards=open_t["root_causes"], text=open_t["text"],
                    count_by_severity={v: sum(c["severity"] == v for c in cards) for v in ("critical", "warning", "info")},
                    basis=("One card per root cause; each card's Rs/month is the latest occurrence's trailing 28-day estimate, "
                           "so the 24 h and 30 d views show the same price. The open total adds distinct opportunity root causes "
                           "with a positive estimate; risks (e.g. a demand spike) and Rs 0 information items are counted separately and never added. "
                           "Heats in peak hours are a question to confirm: to_confirm_rs is that day's amount and is in no total."),
                    provenance="simulated"), window=window, provenance="simulated")


def set_action(s, now, action_id, status, assignee=None, note=None, session=DEFAULT_SESSION):
    # Search bounded windows as the action may have come from the historical inbox.
    recent = findings(s, now, "30d", session)
    found = next((f for f in recent if f["id"] == action_id), None)
    if found is None:
        return None
    group = [f for f in recent if f["root_cause"] == found["root_cause"]]
    for member in group:
        s.store.upsert_action(member["id"], status, assignee, note, session=session)
    state = s.store.action_states(session)[action_id]
    return {**found, "status": state["status"], "assignee": state["assignee"], "group_ids": [f["id"] for f in group]}


# ---------------------------------------------------------------- schedule

def production_day_on_or_after(day):
    # The demo plant does not melt on Sundays (config.py, twin.py).
    while day.weekday() == 6:
        day += timedelta(days=1)
    return day


def day_label(day):
    return pd.Timestamp(day).strftime("%a %d %b").replace(" 0", " ")


PUBLIC_PLAN_SCOPE = "public"


def _digest(value, n=16):
    return sha256(json.dumps(jsonsafe(value), sort_keys=True).encode()).hexdigest()[:n]


def _plan_id(identity):
    """Plan identity (R2SOL14): day, data revision, every displayed input, the base
    load, the full heat cycle, the reference plan, the chosen starts and the valuation."""
    return _digest(identity)


def _scope(session):
    return PUBLIC_PLAN_SCOPE if session in (None, DEFAULT_SESSION) else session


def _store_plan(s, response, now, session=None):
    """Persist the exact plan with its revision, expiry, scope and computing clock.

    The plan computed at the latest clock instant for a (scope, day, inputs) is the
    current one; earlier ones are superseded (store.save_plan). Re-storing is an
    idempotent upsert, so a plan purged by TTL/cap or a session reset reappears
    whenever it is served again.
    """
    s.store.save_plan(_scope(session), response["plan_id"], response["day"], response["data_revision"], response["input_key"],
                      response["expires_at"], jsonsafe(plan_summary(response)), computed_at=now)


def plan_state(s, record, now=None):
    """(status, reason) of a stored plan against the current data and dispatch clock."""
    if record is None:
        return "unknown_plan", "unknown"
    if record["revision"] != s.revision:
        return "unknown_plan", "stale"
    dispatch = s.dispatch_now() if now is None else max(now, s.dispatch_now())
    if record.get("expires_at") is None or pd.Timestamp(record["expires_at"]) <= dispatch:
        return "unknown_plan", "expired"
    if record.get("superseded_by"):
        return "unknown_plan", "superseded"
    return "ok", None


PLAN_REASONS = {
    "unknown": "No such plan for this session.",
    "stale": "The plant data changed after this plan was made; open the Scheduler for a fresh plan.",
    "superseded": "A newer plan replaced this one for the same day and inputs.",
    "expired": "This plan's first heat has already started (judged by the demo dispatch clock).",
}


def get_plan(s, plan_id, session=None, now=None):
    """A stored plan summary visible to the session (its own scope or public),
    or ``{status: "unknown_plan", reason, message}`` when unknown, stale, superseded or expired."""
    if not isinstance(plan_id, str) or not plan_id.isalnum() or len(plan_id) > 64:
        record = None
    else:
        scopes = (PUBLIC_PLAN_SCOPE,) if _scope(session) == PUBLIC_PLAN_SCOPE else (_scope(session), PUBLIC_PLAN_SCOPE)
        record = s.store.get_plan(plan_id, scopes)
    status, reason = plan_state(s, record, now)
    if status != "ok":
        return dict(status="unknown_plan", plan_id=plan_id, reason=reason, message=PLAN_REASONS[reason],
                    superseded_by=record.get("superseded_by") if record else None, provenance="modelled")
    return record["payload"]


def approve_plan(s, now, plan_id, session, approved_by=None):
    """Idempotent approval of an exact, current, unexpired plan for this session."""
    plan = get_plan(s, plan_id, session, now)
    if plan.get("status") == "unknown_plan":
        return dict(plan, approved=False)
    approval, changed, replaced = s.store.approve_plan(_scope(session), plan["day"], plan_id, s.dispatch_now().isoformat(), approved_by)
    return dict(status="approved" if changed else "already_approved", approved=True, plan_id=plan_id, day=plan["day"],
                approved_at=approval["approved_at"], approved_by=approval["approved_by"], replaces=replaced,
                data_revision=plan.get("data_revision"), expires_at=plan.get("expires_at"), provenance="modelled")


def approval_state(s, now, plan_id, session):
    """Read-only: is this exact plan the approved plan for its day in this session's scope?
    Lets the Scheduler show an approval made on the supervisor's phone."""
    plan = get_plan(s, plan_id, session, now)
    if plan.get("status") == "unknown_plan":
        return dict(plan_id=plan_id, approved=False, status="unknown_plan", reason=plan.get("reason"),
                    message=plan.get("message"), provenance="modelled")
    row = s.store.plan_approval(_scope(session), plan["day"])
    approved = bool(row and row["plan_id"] == plan_id)
    return dict(plan_id=plan_id, day=plan["day"], approved=approved, status="approved" if approved else "not_approved",
                approved_at=row["approved_at"] if approved else None, approved_by=row["approved_by"] if approved else None,
                other_plan_approved=row["plan_id"] if row and not approved else None,
                expires_at=plan.get("expires_at"), data_revision=plan.get("data_revision"), provenance="modelled")


def schedule(s, now, overrides=None, day=None, session=None):
    response = _schedule(s, now, overrides, day)
    if response["result"]["status"] in ("optimal", "time_limit") and response["result"]["starts"]:
        _store_plan(s, response, now, session)
    return response


def _schedule(s, now, overrides=None, day=None):
    overrides = dict(overrides or {})
    requested = day or now.date() + timedelta(days=1)
    day = production_day_on_or_after(requested)
    rolled_from = str(requested) if day != requested else None
    key = ("schedule", now, str(day), rolled_from, json.dumps(overrides, sort_keys=True))
    custom = bool(overrides)

    def build():
        cfg = s.cfg
        multipliers = {k: overrides.pop(k) for k in ("peak_multiplier", "solar_multiplier", "night_multiplier") if k in overrides}
        if multipliers:
            cfg = cfg.with_tariff(**multipliers)
        kwp = overrides.pop("solar_kwp", 0)
        slot = cfg.scheduler.slot_minutes
        # Past reporting production days only; time-of-day average of non-furnace load.
        r = readings(s, now)
        report_dates = set(s.daily.loc[(s.daily.phase == "reporting") & s.daily.production_day & (s.daily.date < now.date()), "date"].tail(14))
        hist = r.loc[np.isin(r.index.date, list(report_dates))]
        if hist.empty:
            hist = r.loc[r.index >= now.normalize() - pd.Timedelta(days=7)]
        profile = (hist.incomer_kw - hist.furnace).clip(lower=0).groupby(hist.index.hour * 60 + hist.index.minute).mean()
        index = pd.date_range(pd.Timestamp(day, tz=TZ) + pd.Timedelta(hours=cfg.plant.shift_start_hour),
            pd.Timestamp(day, tz=TZ) + pd.Timedelta(hours=cfg.plant.shift_end_hour), freq=f"{slot}min", inclusive="left")
        # Mean all minutes in a slot, rather than sampling its first minute.
        base = np.array([profile.reindex(np.arange(t.hour * 60 + t.minute, t.hour * 60 + t.minute + slot)).mean() for t in index])
        base = np.nan_to_num(base)
        pv = renewables.pv_profile(index, kwp, cfg).to_numpy()
        # A heat-count change must not silently change the mould line (R2-D4): a
        # request that sets n_heats plans the mould supply matched to that count
        # (n / shift hours) and discloses it; the default plan uses the configured
        # fixed supply (0.75 sets/h = 12 heats over 16 h).
        matched = "n_heats" in overrides
        inp = scheduler.inputs_from_config(cfg, day, base_load_kw=base, pv_kw=pv,
                                           mould_sets_per_hour=None if matched else "config", **overrides)
        result = scheduler.optimise(inp)
        # With PV, also price the plan the optimiser would pick without knowing about
        # PV under the same PV profile: the difference is the scheduling synergy alone.
        unaware_cost = None
        if kwp:
            plain = scheduler.optimise(replace(inp, pv_kw=None, baseline_starts=[]))
            if plain.starts and plain.status in ("optimal", "time_limit"):
                unaware_cost = scheduler.cost_of_starts(inp, plain.starts, plain.power_supply)
        duration = inp.heat_slots * inp.slot_minutes
        profile_kw = scheduler.furnace_profile_kw(inp)

        def in_peak(start):
            span = pd.date_range(pd.Timestamp(start), periods=inp.heat_slots, freq=f"{slot}min")
            return bool(band_mask(span, cfg.tariff).any())

        def slots(starts, ps=None):
            return [dict(start=st, end=(pd.Timestamp(st) + pd.Timedelta(minutes=duration)).isoformat(),
                         band=tod_band(pd.Timestamp(st).hour + pd.Timestamp(st).minute / 60, cfg.tariff),
                         overlaps_peak=in_peak(st), **({"ps": ps[i]} if ps is not None else {})) for i, st in enumerate(starts)]

        def furnace(starts):
            out = np.zeros(len(index))
            for st in starts:
                pos = int(round((pd.Timestamp(st) - index[0]).total_seconds() / (slot * 60)))
                end = min(len(out), pos + inp.heat_slots)
                out[pos:end] += profile_kw[:end - pos]
            return out

        feasible = result.reference_feasible
        saving = result.saving_rs if feasible and np.isfinite(result.saving_rs) else None
        load = pd.DataFrame(dict(base_kw=base, furnace_baseline_kw=furnace(result.baseline_starts),
                                 furnace_optimised_kw=furnace(result.starts), pv_kw=pv), index=index)
        mould_rate = inp.mould_rate_per_slot * 60 / inp.slot_minutes
        inputs = dict(n_heats=inp.n_heats, heat_minutes=duration, slot_minutes=inp.slot_minutes, buffer_max=inp.buffer_max,
                      mould_stock0=inp.mould_stock0, mould_rate_per_hour=mould_rate, mould_sets_per_hour=mould_rate,
                      mould_supply="matched_to_heat_count" if matched else "fixed", mould_basis=inp.mould_basis,
                      contract_demand_kva=inp.contract_demand_kva, power_factor=inp.power_factor,
                      contract_demand_kw=inp.contract_demand_kva * inp.power_factor,
                      pf_basis=f"Demand limit per slot: contract demand x assumed PF {inp.power_factor:.3f} (after-practice PF; the Overview uses the same value)",
                      solar_kwp=kwp, power_supplies=inp.power_supplies,
                      tariff=cfg.tariff.name, multipliers={b: m for b, _, _, m in cfg.tariff.bands}, provenance="assumption")
        cycle = inp.cycle or {}
        heat_cycle = dict(minutes=duration, slots=inp.heat_slots, melt_kw=cycle.get("melt_kw"), hold_kw=cycle.get("hold_kw"),
                          profile_kw=[float(v) for v in profile_kw], quantile=cycle.get("quantile"),
                          quantile_minutes=cycle.get("quantile_minutes"), kwh_per_heat=float(profile_kw.sum() * slot / 60),
                          melt_slots=cycle.get("melt_slots"), hold_slots=cycle.get("hold_slots"), tap_slots=cycle.get("tap_slots"),
                          rounding=cycle.get("rounding"), rounding_policy=cycle.get("rounding_policy"),
                          basis=cycle.get("basis", "Flat profile"), provenance="modelled")
        reference = dict(method=scheduler.REFERENCE_METHOD, feasible=feasible, status=result.reference_status,
                         violations=result.reference_violations, configured_starts=result.configured_starts,
                         configured_violations=result.configured_violations, provenance="modelled")
        shown_inputs = {k: v for k, v in inputs.items() if k != "provenance"}
        result_dict = result.to_dict()
        identity = dict(day=str(day), revision=s.revision, inputs=shown_inputs, custom=custom, rolled_from=rolled_from,
                        base_kw=[round(float(v), 3) for v in base], pv_kw=[round(float(v), 3) for v in pv],
                        heat_cycle={k: v for k, v in heat_cycle.items() if k != "provenance"},
                        reference={k: v for k, v in reference.items() if k != "provenance"},
                        baseline_starts=list(result.baseline_starts),
                        starts=list(result.starts), power_supply=result_dict.get("power_supply"),
                        valuation=dict(cost_rs=result_dict.get("cost_rs"), baseline_cost_rs=result_dict.get("baseline_cost_rs"),
                                       saving_rs=saving, status=result.status))
        plan_id = _plan_id(identity)
        # A plan expires at its first planned start, judged by the dispatch clock.
        expires_at = pd.Timestamp(min(result.starts)).tz_convert(TZ).isoformat() if result.starts else None
        solved = result.status in ("optimal", "time_limit") and bool(result.starts)
        explanation = dict(result_dict.get("explanation") or {}, provenance="modelled") if result_dict.get("explanation") else None
        infeasible = None
        if not solved:
            shift_min = (cfg.plant.shift_end_hour - cfg.plant.shift_start_hour) * 60
            need = inp.n_heats * duration / max(1, inp.power_supplies)
            infeasible = dict(status=result.status, n_heats=inp.n_heats, heat_minutes=duration, shift_minutes=shift_min,
                              reason=(f"{inp.n_heats} heats x {duration} min = {inp.n_heats * duration:,} min of furnace time exceeds the "
                                      f"{shift_min:,}-minute shift on {inp.power_supplies} supply" + ("" if inp.power_supplies == 1 else "s")
                                      if need > shift_min else
                                      "No plan satisfies the shift, mould-readiness, floor-buffer and contract-demand limits for these inputs"),
                              mould_basis=inp.mould_basis, provenance="modelled")
        response = dict(plan_id=plan_id, data_revision=s.revision, expires_at=expires_at, input_key=_digest(dict(day=str(day), inputs=shown_inputs, custom=custom)),
                        day=str(day), day_label=day_label(day), next_production_day=f"Next production day \u00b7 {day_label(day)}",
                        rolled_from=rolled_from, custom=custom, inputs=inputs, heat_cycle=heat_cycle, reference=reference,
                        explanation=explanation, infeasible=infeasible,
                        result=result_dict, baseline_slots=slots(result.baseline_starts),
                        optimised_slots=slots(result.starts, result.power_supply), load=points(load), bands=bands(day, cfg),
                        annual_saving_rs=saving * cfg.plant.production_days_per_year if saving is not None else None,
                        solar_unaware_cost_rs=unaware_cost, provenance="modelled")
        return response
    return s.cached(key, build)


def plan_summary(plan):
    r, inputs = plan["result"], plan["inputs"]
    saving = r["saving_rs"] if plan["reference"]["feasible"] and r["saving_rs"] is not None and np.isfinite(r["saving_rs"]) else None
    return dict(plan_id=plan["plan_id"], day=plan["day"], day_label=plan["day_label"], rolled_from=plan["rolled_from"],
                starts=r["starts"], baseline_starts=r["baseline_starts"], saving_rs_day=saving,
                heats_moved_out_of_peak=r["heats_moved_out_of_peak"], status=r["status"], n_heats=inputs["n_heats"],
                heat_minutes=inputs["heat_minutes"], custom=plan["custom"], reference_feasible=plan["reference"]["feasible"],
                mould_ready=dict(initial_heats=inputs["mould_stock0"], per_hour=inputs["mould_rate_per_hour"],
                                 supply=inputs.get("mould_supply"), basis=inputs.get("mould_basis")),
                napkin=(plan.get("explanation") or {}).get("napkin"),
                data_revision=plan.get("data_revision"), expires_at=plan.get("expires_at"),
                provenance="modelled")


def schedule_sensitivity(s, compute=True):
    """The cached scheduler sensitivity table (``DemoState.sensitivity``) for the
    default plan day, or ``status: "pending"`` when ``compute`` is False and no copy exists."""
    table = s.sensitivity(compute=compute)
    if table is None:
        return dict(status="pending", day=str(s.plan_day), data_revision=s.revision,
                    note="Not computed yet: GET /api/schedule/sensitivity computes it once (about 17 s) and caches it.",
                    provenance="modelled")
    return dict(table, status="ok", data_revision=s.revision, provenance="modelled")


# ---------------------------------------------------------------- M&V

TARIFF_MEASURES = {
    "ToD": "Bill ToD split: peak-band share of kWh, before vs after (peak energy share tile).",
    "Power-factor": "Monthly bill: average PF against the tariff's 0.90 penalty threshold.",
}
# One period convention for every per-month comparison (R2SOL09): per 30 days.
PER_30D_FROM_YEAR = 30 / 365
MONEY_BASIS_TEXT = (
    "Measured: the estimated value of avoided electricity summed over the usable reporting days, at each day's energy rate. "
    "Run-rate: that value per usable day x 30 (unweighted 30-day equivalent of the retained sample). "
    "Annualised: mean avoided value per retained production day and per retained idle day, weighted by the plant calendar "
    "(production and idle days per year) instead of the retained sample mix. "
    "Conservative sensitivity: excluded days earn nothing (the usable-day sum treated as a month). "
    "The 90% band applies to avoided kWh only.")
INVOICE_RULE = ("Zero invoices its share of the estimated saving on usable days only: days excluded by the meter or "
                "heat-data checks are not invoiced.")
BAND_NOTE = "The 90% band is on avoided kWh only (absolute, relative and range); rupees carry no relative band because daily rates vary."


def _rate_series(report):
    return (report.cost_rs / report.kwh).set_axis(report.date.astype(str))


def money_basis(verified, report=None, complete=None, cfg=None):
    """R2-D6 + Finding 5: one money basis for the twin estimate, labelled with day counts,
    retained production/idle mix, production-only reduction, and calendar-weighted annualisation."""
    days = int(verified.get("days") or 0) if verified else 0
    if not verified or not days:
        return None
    rs, kwh = float(verified["avoided_rs"]), float(verified["avoided_kwh"])
    run, run_kwh = rs / days * 30, kwh / days * 30
    unweighted_annual_rs, unweighted_annual_kwh = run * 365 / 30, run_kwh * 365 / 30
    band, rng = verified.get("kwh_band_90") or {}, verified.get("kwh_range_90") or {}
    annual_rs, annual_kwh = unweighted_annual_rs, unweighted_annual_kwh
    annualisation = "Unweighted 30-day equivalent x 365/30"
    run_rate_label = "30-day equivalent (value per usable day x 30)"
    sample_mix = production_only = idle_only = calendar_mix = None
    if report is not None and len(report) and verified.get("series"):
        s_df = pd.DataFrame(verified["series"]).assign(_d=lambda f: f["date"].astype(str))
        r_df = report.assign(_d=report["date"].astype(str), _rate=report["cost_rs"] / report["kwh"],
                             _prod=report["production_day"].astype(bool))
        joined = r_df[["_d", "_rate", "_prod"]].merge(s_df[["_d", "baseline", "actual", "saving"]], on="_d", how="inner")
        if len(joined):
            prod_sub = joined.loc[joined["_prod"]]
            idle_sub = joined.loc[~joined["_prod"]]
            prod_n, idle_n = int(len(prod_sub)), int(len(idle_sub))
            if complete is not None and "phase" in complete:
                rep_all = complete.loc[complete["phase"] == "reporting"]
            else:
                rep_all = report
            rep_prod_total = int(rep_all["production_day"].astype(bool).sum()) if len(rep_all) else prod_n
            rep_idle_total = int((~rep_all["production_day"].astype(bool)).sum()) if len(rep_all) else idle_n
            rep_total = rep_prod_total + rep_idle_total

            def _slice(sub):
                b = float(sub["baseline"].sum())
                a = float(sub["actual"].sum())
                sv = float(sub["saving"].sum())
                sv_rs = float((sub["saving"] * sub["_rate"]).sum())
                return dict(days=int(len(sub)), baseline_kwh=b, actual_kwh=a, avoided_kwh=sv,
                            avoided_pct=(sv / b) if b > 0 else None, avoided_rs=sv_rs)

            production_only = _slice(prod_sub)
            idle_only = _slice(idle_sub)
            retained_idle_share = idle_n / len(joined)
            reporting_idle_share = (rep_idle_total / rep_total) if rep_total else None
            prod_pct_text = f"{production_only['avoided_pct']:.1%}" if production_only["avoided_pct"] is not None else "n/a"
            sample_mix = dict(
                retained_production_days=prod_n,
                total_production_days=rep_prod_total,
                retained_idle_days=idle_n,
                total_idle_days=rep_idle_total,
                retained_idle_share=retained_idle_share,
                reporting_idle_share=reporting_idle_share,
                idle_share_of_avoided_kwh=(idle_only["avoided_kwh"] / kwh) if kwh else None,
                summary=(
                    f"Counts {prod_n} of {rep_prod_total} production days and {idle_n} of {rep_idle_total} idle days "
                    f"({retained_idle_share:.1%} idle vs {reporting_idle_share:.1%} in the reporting period). "
                    f"On production days alone: {prod_pct_text}."
                    if reporting_idle_share is not None else
                    f"Counts {prod_n} production and {idle_n} idle days. On production days alone: {prod_pct_text}."
                ),
            )
            run_rate_label = f"Unweighted 30-day equivalent ({prod_n} prod + {idle_n} idle usable days)"
            if cfg is not None:
                cal_p = int(cfg.plant.production_days_per_year)
                cal_i = int(cfg.plant.non_production_days_per_year)
                cal_total = cal_p + cal_i
                weighted = prod_n > 0 and idle_n > 0 and cal_total > 0
                if weighted:
                    annual_rs = (production_only["avoided_rs"] / prod_n) * cal_p + (idle_only["avoided_rs"] / idle_n) * cal_i
                    annual_kwh = (production_only["avoided_kwh"] / prod_n) * cal_p + (idle_only["avoided_kwh"] / idle_n) * cal_i
                    annualisation = (
                        f"Calendar-weighted: {cal_p} production + {cal_i} idle days/yr "
                        f"({cal_i / cal_total:.1%} idle, plant calendar mix)"
                    )
                else:
                    annualisation = "Unweighted 30-day equivalent x 365/30 (both day types not present)"
                calendar_mix = dict(
                    production_days_per_year=cal_p,
                    idle_days_per_year=cal_i,
                    idle_share=(cal_i / cal_total) if cal_total else None,
                    method="plant_calendar" if weighted else "unweighted_fallback",
                    label=f"{cal_p} production + {cal_i} idle days/yr ({cal_i / cal_total:.1%} idle)" if cal_total else "",
                    annual_rs_yr=annual_rs,
                    annual_kwh_yr=annual_kwh,
                    rs_per_30d=annual_rs * 30 / 365,
                )
    return dict(
        days=days, measured_rs=rs, measured_kwh=kwh,
        measured_label=f"Rs {rs:,.0f} over {days} usable reporting days",
        kwh_band_90=dict(absolute_kwh=band.get("absolute_kwh"), relative=band.get("relative")),
        kwh_range_90=dict(low=rng.get("low"), high=rng.get("high")),
        kwh_range_label=(f"{kwh:,.0f} kWh avoided over {days} usable days; 90% regression-only range "
                         f"{rng['low']:,.0f}-{rng['high']:,.0f} kWh" if rng.get("low") is not None else None),
        run_rate_rs_30d=run, run_rate_kwh_30d=run_kwh,
        run_rate_label=run_rate_label,
        run_rate_formula=f"Rs {rs:,.0f} / {days} usable days x 30 = Rs {run:,.0f}",
        annual_rs_yr=annual_rs, annual_kwh_yr=annual_kwh, annualisation=annualisation,
        unweighted_annual_rs_yr=unweighted_annual_rs, unweighted_annual_kwh_yr=unweighted_annual_kwh,
        calendar_weighted_rs_30d=annual_rs * 30 / 365,
        sample_mix=sample_mix, production_only=production_only, idle_only=idle_only, calendar_mix=calendar_mix,
        conservative_rs_month=rs, conservative_rs_yr=rs * 365 / 30, conservative_change=rs / run - 1 if run else None,
        conservative_label=f"Conservative sensitivity: excluded days earn nothing (the {days}-day sum treated as a month)",
        rupee_band=None, band_note=BAND_NOTE, invoice_rule=INVOICE_RULE, basis=MONEY_BASIS_TEXT,
        scope="Energy only; ToD and PF bill effects are excluded (they need agreed bill-based terms).",
        provenance="simulated")


def _pro_case(c, saving):
    net = saving - c.saas_rs_per_month
    payback = (lambda capex: capex / net if net > 0 else None)
    return dict(saving_rs_month=saving, saas_rs_month=c.saas_rs_per_month, net_rs_month=net,
                payback_months_all_in=payback(c.all_in_capex_rs), payback_months_savings_bundle=payback(c.savings_capex_rs),
                cash_36m=dict(months=36, net_saving_rs=net * 36, net_after_all_in_rs=net * 36 - c.all_in_capex_rs,
                              net_after_savings_bundle_rs=net * 36 - c.savings_capex_rs, provenance="modelled"),
                provenance="modelled")


def _zero_case(c, saving):
    share, principal = c.zero_capex_share_of_savings, c.zero_financed_rs
    invoice = max(0.0, saving) * share
    return dict(saving_rs_month=saving, share=share, invoice_rs_month=invoice, plant_keeps_rs_month=saving - invoice,
                financed_capex_rs=principal, recovery_months=principal / invoice if invoice > 0 else None,
                cash_36m=dict(months=36, plant_saving_rs=saving * 36, financier_receipts_rs=invoice * 36,
                              financier_net_rs=invoice * 36 - principal, plant_keeps_rs=(saving - invoice) * 36, provenance="modelled"),
                provenance="modelled")


def commercials(cfg, money):
    """Pro and Zero on the 30-day-equivalent run-rate, with the conservative
    sensitivity and the lender downside (R2-D6, R2-D7). Twin energy savings only."""
    c = cfg.commercials
    capex = dict(all_in_rs=c.all_in_capex_rs, savings_bundle_plus_full_kit_rs=c.savings_capex_rs, zero_financed_rs=c.zero_financed_rs,
                 kit_installed_rs=c.kit_capex_rs, savings_bundle_rs=c.savings_bundle_rs, compliance_rs=c.compliance_rs,
                 label=c.non_schneider_label, provenance="assumption")
    if money is None:
        return dict(status="insufficient_data", capex=capex, pro=None, zero=None, lender_downside=None,
                    invoice_rule=INVOICE_RULE, provenance="modelled")
    run, cons = money["run_rate_rs_30d"], money["conservative_rs_month"]
    return dict(
        status="ok", basis_label="30-day equivalent", run_rate_rs_month=run, conservative_rs_month=cons,
        capex=capex,
        pro=dict(run_rate=_pro_case(c, run), conservative=_pro_case(c, cons), headline="payback_months_all_in",
                 basis=(f"Owner pays Rs {c.all_in_capex_rs / 1e5:,.1f} L for meters, repairs and compliance equipment together "
                        f"(Rs {c.savings_capex_rs / 1e5:,.1f} L for the Full kit + savings bundle only) and "
                        f"Rs {c.saas_rs_per_month:,.0f}/month SaaS; saving = twin run-rate."),
                 provenance="modelled"),
        zero=dict(run_rate=_zero_case(c, run), conservative=_zero_case(c, cons), principal_rs=c.zero_financed_rs, funds=list(c.zero_funds),
                  basis=(f"Financier funds the Full kit + savings bundle (Rs {c.zero_financed_rs / 1e5:,.1f} L) and receives "
                         f"{c.zero_capex_share_of_savings:.0%} of the estimated saving for 36 months; compliance items stay with the owner."),
                  provenance="modelled"),
        lender_downside=dict(run_rate=annual.lender_downside(cfg, run), conservative=annual.lender_downside(cfg, cons),
                             shortfall=c.lender_shortfall_share, provenance="modelled"),
        invoice_rule=INVOICE_RULE,
        scope=("Twin energy savings only; excludes finance cost, service fees beyond the SaaS, and bill-only measures (ToD, PF), "
               "which need agreed bill-based terms. All non-Schneider capex is a planning assumption, no quote."),
        provenance="modelled")


def _zero_capex(cfg, money):
    """Legacy ``zero_capex`` block, now on the 30-day-equivalent run-rate and the Rs 15 L principal."""
    c = cfg.commercials
    if money is None:
        return dict(share=c.zero_capex_share_of_savings, invoice_rs_month=None, plant_keeps_rs_month=None,
                    financed_capex_rs=c.zero_financed_rs, recovery_months=None, cash_36m=None, basis="Insufficient data",
                    invoice_rule=INVOICE_RULE, provenance="modelled")
    run, cons = money["run_rate_rs_30d"], money["conservative_rs_month"]
    return dict(_zero_case(c, run), basis_label="30-day equivalent", conservative=_zero_case(c, cons),
                lender_downside=annual.lender_downside(cfg, run), invoice_rule=INVOICE_RULE,
                basis=(f"Share of the twin's estimated avoided-electricity value at the 30-day-equivalent run-rate "
                       f"(Rs {run:,.0f}/month); principal = Full kit + savings bundle (Rs {c.zero_financed_rs / 1e5:,.1f} L). "
                       "Excludes finance cost, service fees and bill-only measures (ToD, PF), which need agreed bill-based terms."),
                provenance="modelled")


def _attach_unresolved(s, now, complete):
    """Attach post-interpolation unresolved incomer minutes from readings.

    Computed from readings rather than relying on DataFrame attrs, because
    SQLite round-trips and concatenation drop attrs.
    """
    complete = complete.reset_index(drop=True).copy()
    if complete.empty:
        complete["unresolved_incomer_min"] = pd.Series(dtype=int)
        return complete
    unres = s.cached(
        ("unresolved_incomer", now),
        lambda: aggregate.unresolved_incomer_minutes(readings(s, now), tz=s.cfg.plant.timezone),
    )
    complete["unresolved_incomer_min"] = complete["date"].map(lambda d: int(unres.get(d, 1440))).astype(int)
    return complete


def _short_date(day):
    ts = pd.Timestamp(day)
    return f"{ts.day} {ts.strftime('%b')}"


def _missing_heats_for_day(heats_frame, day, tz):
    if heats_frame.empty:
        return []
    starts = pd.DatetimeIndex(heats_frame.start).tz_convert(tz)
    rows = heats_frame.loc[(starts.date == day) & heats_frame.tonnes.isna()].sort_values("start")
    out = []
    for r in rows.itertuples(index=False):
        from_log = pd.notna(r.heat_no)
        no = heat_number(r.heat_no) if from_log else heat_number(r.heat_id)
        start_ts = pd.Timestamp(r.start).tz_convert(tz)
        end_ts = pd.Timestamp(r.end).tz_convert(tz)
        log_flag = getattr(r, "log_flag", None)
        if log_flag not in ("missing_log", "implausible_tonnage"):
            log_flag = "implausible_tonnage" if from_log else "missing_log"
        example = f"H {no} <FG|SG> <real kg>" if no is not None else "H <no> <FG|SG> <real kg>"
        out.append(dict(
            date=str(day),
            heat_id=str(r.heat_id),
            heat_no=no,
            heat_no_source="heat_log" if from_log else "detected_order",
            start=start_ts.isoformat(),
            start_time=start_ts.strftime("%H:%M"),
            end=end_ts.isoformat(),
            log_flag=log_flag,
            prompt_example=example,
        ))
    return out


def _suspect_heats_for_day(heats_frame, day, cfg, tz):
    """Heats on ``day`` whose meter energy and logged weight disagree (carbon.unreconciled_flag)."""
    if heats_frame.empty:
        return []
    starts = pd.DatetimeIndex(heats_frame.start).tz_convert(tz)
    rows = heats_frame.loc[(starts.date == day) & heats_frame.sec_kwh_per_t.notna()].sort_values("start")
    out = []
    for r in rows.itertuples(index=False):
        kind = carbon.unreconciled_flag(r, cfg)
        if not kind:
            continue
        start_ts = pd.Timestamp(r.start).tz_convert(tz)
        out.append(dict(
            heat_id=str(r.heat_id),
            start_time=start_ts.strftime("%H:%M"),
            kwh=float(r.kwh),
            tonnes=float(r.tonnes) if pd.notna(r.tonnes) else None,
            sec_kwh_per_t=float(r.sec_kwh_per_t),
            flag=kind,
        ))
    return out


def _uncounted_days(s, now, complete, excluded):
    """Enrich excluded days and build actionable uncounted_days for recent/reporting days."""
    if not excluded:
        return [], []
    tz = s.cfg.plant.timezone
    h = visible_heats(s, now)
    by_date = {str(r.date): r for r in complete.itertuples(index=False)}
    enriched = []
    candidates = []
    has_reporting = bool((complete["phase"] == "reporting").any()) if "phase" in complete else False
    recent_cutoff = str((now.normalize() - pd.Timedelta(days=7)).date())
    for item in excluded:
        d_str = item["date"]
        row = by_date.get(d_str)
        day_obj = row.date if row is not None else pd.Timestamp(d_str).date()
        unres = int(getattr(row, "unresolved_incomer_min", 0)) if row is not None else 0
        heats_det = int(getattr(row, "heats", 0)) if row is not None else 0
        heats_mat = int(getattr(row, "heats_matched", 0)) if row is not None else 0
        heats_logged = int(getattr(row, "heats_logged", 0)) if row is not None and hasattr(row, "heats_logged") else None
        heat_kwh = float(getattr(row, "heat_kwh", 0.0) or 0.0) if row is not None else 0.0
        furn_kwh = float(getattr(row, "kwh_furnace", 0.0) or 0.0) if row is not None else 0.0
        missing = _missing_heats_for_day(h, day_obj, tz) if heats_det > heats_mat else []
        suspect = _suspect_heats_for_day(h, day_obj, s.cfg, tz)
        miss_n = len(missing)
        enriched.append({**item, "unresolved_minutes": unres, "missing_weight_count": miss_n})
        include = (item.get("phase") == "reporting") if has_reporting else (d_str >= recent_cutoff)
        if not include:
            continue
        furn_share = (heat_kwh / furn_kwh) if furn_kwh > 0 else 0.0
        reconciliation_reasons = []
        if unres == 0 and heats_det > 0 and heats_logged is not None and heats_det != heats_logged:
            reconciliation_reasons.append(
                f"{heats_det} detected heat signature{'s' if heats_det != 1 else ''} vs "
                f"{heats_logged} pour-log entr{'y' if heats_logged == 1 else 'ies'}"
            )
        for sh in suspect:
            desc = "implausibly low" if sh["flag"] == "possible_split" else "implausibly high"
            reconciliation_reasons.append(f"{sh['heat_id']} shows {sh['sec_kwh_per_t']:.0f} kWh/t ({desc})")
        needs_reconciliation = bool(reconciliation_reasons)
        can_count = bool(
            unres == 0
            and not needs_reconciliation
            and item.get("code") in ("heat_log_gap", "no_tonnage")
            and heats_det > 0
            and furn_share >= mv.HEAT_ENERGY_MIN
        )
        short = _short_date(day_obj)
        if unres > 0:
            prompt = (
                f"{unres} incomer minute{'s' if unres != 1 else ''} missing on {short}; "
                "this day cannot be counted until a cumulative register reconciles it."
            )
        elif needs_reconciliation:
            # A supervisor reads this: say what the meter and the log show, then what to look at.
            named = [f"heat {m['heat_no']} ({m['start_time']})" for m in missing if m.get("heat_no")]
            look = ", ".join(named[:3]) + (" and more" if len(named) > 3 else "")
            counts = f"On {short} the meter shows {heats_det} heats and the log has {heats_logged}."
            if any(sh["flag"] == "possible_split" for sh in suspect):
                at = " and ".join(sorted({*(m["start_time"] for m in missing), *(sh["start_time"] for sh in suspect)})[:3])
                prompt = f"{counts} One heat may have been counted twice. Check {at} in the pour log before adding a weight."
            elif heats_logged is not None and heats_det != heats_logged:
                prompt = f"{counts} Check {look or 'every heat'} in the pour log."
            else:
                ids = ", ".join(sh["heat_id"] for sh in suspect[:3])
                prompt = f"On {short} the electricity for {ids} does not fit its logged weight. Check the pour log."
        elif miss_n > 0 and can_count:
            if not s.settings.heat_log_commits:
                prompt = (
                    f"{miss_n} heat{'s' if miss_n != 1 else ''} on {short} "
                    f"{'has' if miss_n == 1 else 'have'} no weight "
                    f"({', '.join(m['heat_id'] for m in missing[:3])}{'…' if miss_n > 3 else ''}). "
                    f"Enter {'its real weight' if miss_n == 1 else 'their real weights'} in the plant log for {short}. "
                    "This demo does not save entries."
                )
            else:
                prompt = (
                    f"{miss_n} heat{'s' if miss_n != 1 else ''} on {short} "
                    f"{'has' if miss_n == 1 else 'have'} no weight "
                    f"({', '.join(m['heat_id'] for m in missing[:3])}{'…' if miss_n > 3 else ''}). "
                    f"Enter {'its real grade and weight' if miss_n == 1 else 'their real grades and weights'} in the plant log for "
                    f"{short}, and the day can be counted."
                )
        elif miss_n > 0:
            prompt = f"{miss_n} heat{'s' if miss_n != 1 else ''} on {short} {'has' if miss_n == 1 else 'have'} no weight ({item['reason']})."
        else:
            prompt = f"{day_label(day_obj)} excluded: {item['reason']}."
        candidates.append(dict(
            date=d_str,
            day_label=day_label(day_obj),
            short_date=short,
            phase=item.get("phase"),
            code=item.get("code"),
            check=item.get("check"),
            reason=item.get("reason"),
            unresolved_minutes=unres,
            missing_weight_count=miss_n,
            heats_detected=heats_det,
            heats_matched=heats_mat,
            heats_logged=heats_logged,
            can_count_with_weights=can_count,
            needs_reconciliation=needs_reconciliation,
            reconciliation_reasons=reconciliation_reasons,
            suspect_heats=suspect,
            missing_heats=missing,
            prompt=prompt,
            provenance="simulated",
        ))
    candidates.sort(key=lambda x: x["date"], reverse=True)
    return enriched, candidates


def eligible_phase_statistics(s, now, complete, usable_mask):
    """Per-phase production stats restricted to the exact completed, eligible M&V dates.

    Reports calendar days and eligible production days separately. Uses matched
    detected heats (never simulator truth) on the eligible production dates only.
    """
    from urjalens.cycle import heat_cycle
    cfg = s.cfg
    p, t = cfg.plant, cfg.twin
    nominal = float(heat_cycle(cfg).minutes)
    tap = float(np.mean(t.tap_off_min_range))
    tz = p.timezone
    h = visible_heats(s, now).copy()
    if len(h):
        starts_local = pd.DatetimeIndex(h.start).tz_convert(tz)
        ends_local = pd.DatetimeIndex(h.end).tz_convert(tz)
        h["_date"] = starts_local.date
        start_min = starts_local.hour * 60 + starts_local.minute
        end_min = (ends_local - ends_local.normalize()).total_seconds() / 60
        end_min = np.where(ends_local.normalize() == starts_local.normalize(), end_min, 1440 + end_min)
        duration = (ends_local - starts_local).total_seconds() / 60
        h["_start_min"] = start_min
        h["_end_min"] = end_min
        h["_dur"] = duration
    usable = complete.loc[usable_mask] if len(complete) else complete
    rows = {}
    for phase in ("baseline", "adoption", "reporting"):
        all_p = complete.loc[complete.phase == phase] if "phase" in complete else complete.iloc[:0]
        elig_p = usable.loc[usable.phase == phase] if "phase" in usable else usable.iloc[:0]
        elig_prod = elig_p.loc[elig_p.production_day.astype(bool)] if len(elig_p) else elig_p
        cal_days = int(len(all_p))
        elig_days = int(len(elig_p))
        prod_days = int(len(elig_prod))
        idle_days = elig_days - prod_days
        excl_days = cal_days - elig_days
        prod_dates = set(elig_prod.date) if prod_days else set()
        hp = h.loc[h["_date"].isin(prod_dates)] if (len(h) and prod_dates) else h.iloc[:0]
        liquid = float(elig_prod.liquid_t.sum()) if prod_days else 0.0
        good = liquid * p.casting_yield
        rows[phase] = dict(
            days=cal_days,
            calendar_days=cal_days,
            eligible_days=elig_days,
            idle_days=idle_days,
            excluded_days=excl_days,
            production_days=prod_days,
            eligible_production_days=prod_days,
            heats=int(len(hp)),
            total_liquid_t=liquid if prod_days else None,
            total_good_t=good if prod_days else None,
            heats_per_day=(len(hp) / prod_days) if prod_days else None,
            liquid_t_per_day=(liquid / prod_days) if prod_days else None,
            good_t_per_day=(good / prod_days) if prod_days else None,
            starts_before_shift=int((hp["_start_min"] < p.shift_start_hour * 60).sum()) if len(hp) else 0,
            ends_after_shift=int((hp["_end_min"] > p.shift_end_hour * 60).sum()) if len(hp) else 0,
            mean_hold_min=float(hp.hold_min.mean()) if len(hp) else None,
            heats_over_nominal_cycle=int((hp["_dur"] + tap > nominal).sum()) if len(hp) else 0,
        )
    return dict(
        phases=rows,
        nominal_cycle_min=nominal,
        casting_yield=p.casting_yield,
        yield_label=f"good tonnes at an assumed {p.casting_yield:.0%} casting yield (not measured)",
        shift=f"{p.shift_start_hour:02d}:00-{p.shift_end_hour:02d}:00",
        over_cycle_rule=f"power-on minutes + mean tap {tap:g} min > nominal cycle {nominal:g} min",
        basis="Completed, eligible M&V dates only (same day set as the regression); rates divide by eligible production days, with calendar and idle days shown separately.",
        wording="Production-adjusted on the twin, with the same assumed yield.",
        provenance="simulated",
    )


def _by_measure(s, now, complete, usable_mask):
    """Sub-meter engineering estimates per 30 days, normalised (R2K13d).

    Furnace: (baseline - reporting) furnace kWh per liquid tonne x reporting liquid
    tonnes per day x 30. Other channels: mean kWh per production day and per
    non-production day, baseline minus reporting, weighted by the reporting mix.
    Usable days with complete channel coverage only (missing hours never become
    zero or a saving). Not additive to the whole-facility estimate.
    """
    cfg = s.cfg
    usable = complete.loc[usable_mask] if len(complete) else complete
    base, rep = usable.loc[usable.phase == "baseline"], usable.loc[usable.phase == "reporting"]
    out = []
    if not len(base) or not len(rep):
        return out
    days = set(base.date) | set(rep.date)
    r = readings(s, now.normalize())
    r = r.loc[np.isin(r.index.date, list(days))]
    channels = ("furnace", "compressor", "cooling", "lighting")
    if len(r):
        r_filled = aggregate.interpolate_short_gaps(r[list(channels)])
        per_day = (r_filled.groupby(r_filled.index.date).sum(min_count=1) / 60)
        valid_counts = r_filled.apply(lambda col: np.isfinite(col.to_numpy(dtype=float)) & (col.to_numpy(dtype=float) >= 0))
        counts_by_day = valid_counts.groupby(r_filled.index.date).sum()
        per_day = per_day.where(counts_by_day == 1440)
    else:
        per_day = pd.DataFrame(columns=list(channels))
    unit = cfg.tariff.unit_factor(cfg.urjalens.power_factor)
    rate = cfg.tariff.energy_rs_per_unit * unit

    def frame(f):
        return per_day.reindex(list(f.date)).assign(production=f.production_day.astype(bool).to_numpy(),
                                                    liquid=pd.to_numeric(f.liquid_t, errors="coerce").fillna(0.0).to_numpy())
    b, a = frame(base), frame(rep)
    n_rep = len(a)
    for channel in channels:
        if channel == "furnace":
            bp = b.loc[b.production & (b.liquid > 0) & b.furnace.notna()]
            ap = a.loc[a.production & (a.liquid > 0) & a.furnace.notna()]
            sec_b = float(bp.furnace.sum() / bp.liquid.sum()) if len(bp) and bp.liquid.sum() > 0 else None
            sec_a = float(ap.furnace.sum() / ap.liquid.sum()) if len(ap) and ap.liquid.sum() > 0 else None
            # Only scale by reporting days whose furnace channel was complete.
            rep_complete_n = int((a.loc[a.production, "furnace"].notna()).sum() + (~a.production).sum())
            tonnes_30d = float(ap.liquid.sum()) / rep_complete_n * 30 if rep_complete_n and len(ap) else None
            kwh = (sec_b - sec_a) * tonnes_30d if None not in (sec_b, sec_a, tonnes_30d) else None
            method = (f"(baseline {sec_b:,.1f} - reporting {sec_a:,.1f} furnace kWh/t liquid) x {tonnes_30d:,.1f} t liquid per 30 days"
                      if kwh is not None else "Insufficient complete production days")
            days_before, days_after = int(len(bp)), int(len(ap))
        else:
            kwh = 0.0
            parts = []
            missing_ref = False
            days_before = days_after = 0
            for flag, name in ((True, "production"), (False, "non-production")):
                bb = b.loc[b.production == flag, channel].dropna()
                aa = a.loc[a.production == flag, channel].dropna()
                days_before += int(len(bb))
                days_after += int(len(aa))
                if len(aa) and not len(bb):
                    missing_ref = True
                elif len(bb) and len(aa):
                    kwh += (float(bb.mean()) - float(aa.mean())) * len(aa) * 30 / n_rep
                    parts.append(f"{name} days {float(bb.mean()):,.0f} -> {float(aa.mean()):,.0f} kWh/day")
            if missing_ref or not parts:
                kwh = None
                method = "Insufficient complete days for channel comparison"
            else:
                method = "Mean kWh per day by day type, weighted by the reporting mix: " + "; ".join(parts)
        out.append(dict(measure=channel, kwh_month=kwh, kwh_30d=kwh, rs_month=kwh * rate if kwh is not None else None,
                        method="Sub-meter engineering estimate", normalisation=method,
                        days_before=days_before, days_after=days_after,
                        note="Per 30 days on usable baseline and reporting days with complete channel data; normalised for production (furnace) or day type (others); not additive to the whole-facility estimate.",
                        provenance="simulated"))
    return out


def mv_response(s, now):
    def build():
        daily = daily_visible(s, now)
        # Regression and uncertainty require complete calendar days; the partial day
        # is excluded. One guarded path for the route and the boot snapshot
        # (demo.gated_mv_fit -> engine mv.gated_savings).
        gated_input = _attach_unresolved(s, now, daily.loc[daily.date < now.date()])
        fit = gated_mv_fit(gated_input)
        complete, usable_mask, excluded = fit["complete"], fit["usable_mask"], fit["excluded"]
        enriched_excluded, uncounted = _uncounted_days(s, now, complete, excluded)
        baseline, report, model, reason = fit["baseline"], fit["report"], fit["model"], fit["reason"]
        status, verified = fit["status"], fit["verified"]
        series = []
        lookup = {x["date"]: x for x in verified.get("series", [])}
        if model is not None:
            fit_rows = complete.loc[usable_mask]
            predicted = mv.predict(model, fit_rows)
            for i, row in fit_rows.iterrows():
                record = lookup.get(str(row.date))
                if record is None:
                    record = dict(date=str(row.date), baseline=float(predicted.loc[i]), actual=row.kwh, saving=float(predicted.loc[i] - row.kwh), cum_saving=None, cum_lo=None, cum_hi=None)
                series.append({**record, "phase": row.phase, "provenance": "simulated"})

        def period(frame):
            return dict(start=str(frame.date.min()) if len(frame) else None, end=str(frame.date.max()) if len(frame) else None, days=int(len(frame)))
        cfg = s.cfg
        money = money_basis(verified, report=report, complete=complete, cfg=cfg) if status == "ok" else None
        real = s.uci["mv"]
        fu = verified.get("fractional_uncertainty_90")
        exclusions = fit["exclusions"]
        window = verified.get("series", []) if status == "ok" else []
        verified_block = {k: verified.get(k) for k in ("avoided_kwh", "avoided_pct", "avoided_rs", "fractional_uncertainty_90",
                                                       "absolute_uncertainty_kwh_90", "meets_50pct_rule", "kwh_band_90",
                                                       "kwh_range_90", "days", "uncertainty_basis")}
        return dict(status=status, insufficient_reason=None if status == "ok" else reason, excluded_days=enriched_excluded,
            uncounted_days=uncounted,
            exclusions=exclusions,
            model=asdict(model) if model else None, fit_label=model.ashrae["label"] if model else None,
            baseline_period=period(baseline), reporting_period=period(report),
            verified=verified_block, holdout=fit["holdout"], money=money,
            labels=dict(result="Estimated on twin", fit=mv.FIT_LABEL, rs_tile="Estimated value of avoided electricity",
                        rs_basis=money["measured_label"] if money else None,
                        kwh_band=(f"\u00b1{verified['absolute_uncertainty_kwh_90']:,.0f} kWh (90%, regression only)" if status == "ok" else None),
                        kwh_range=money["kwh_range_label"] if money else None,
                        exclusions=exclusions["text"],
                        method="Whole-facility regression on twin data (IPMVP Option C-style); sub-meters are engineering estimates",
                        twin="Production-adjusted on the twin, with the same assumed yield."),
            series=series, scatter=jsonsafe(complete[["date", "liquid_t", "kwh", "phase"]]),
            by_measure=_by_measure(s, now, complete, usable_mask),
            zero_capex=_zero_capex(cfg, money), commercials=commercials(cfg, money),
            phase_statistics=eligible_phase_statistics(s, now, complete, usable_mask),
            real_data={k: real[k] for k in ("r2", "cv_rmse", "nmbe", "ashrae")} | dict(
                holdout=real.get("holdout"), wording=real.get("wording"), cv_rmse_label=real.get("cv_rmse_label"),
                dataset="UCI Steel Industry Energy Consumption (Korea, 2018)", provenance="measured"),
            # Alias kept for the bot brief: the measured value over the usable reporting days (= money.measured_rs).
            verified_saving_rs_month=money["measured_rs"] if money else None, verification_cutoff=str(now.normalize().date()),
            verified_window=dict(start=window[0]["date"] if window else None, end=window[-1]["date"] if window else None, days=len(window),
                                 avoided_kwh=money["measured_kwh"] if money else None,
                                 kwh_30d_equivalent=money["run_rate_kwh_30d"] if money else None,
                                 rs_30d_equivalent=money["run_rate_rs_30d"] if money else None,
                                 uncertainty_pct_90=fu, provenance="simulated"),
            reconciliation=_reconciliation(s, money),
            note=("Daily M&V excludes the current partial day, any day with unresolved incomer minutes after short-gap interpolation, "
                  "and any production day without an accepted weight for every detected heat. "
                  "Cumulative bands apply to reporting days only; the band is on kWh only."), provenance="simulated")
    return s.cached(("mv", now), build)


def _reconciliation(s, money):
    """Twin estimate next to the TN-scenario annual model, per 30 days (one convention).

    The annual model's kWh splits into operational measures and the cooling kWh that
    moves with the heat plan (``annual.scheduler_bridge``); its rupees split into
    energy measures and tariff measures (ToD shift, PF), which change the bill
    rather than the kWh and are checked from the bands and the bill.
    """
    if money is None:
        return None
    tn = s.tn
    measures = tn["measures"]
    tariff = [m for m in measures if any(m["measure"].startswith(k) for k in TARIFF_MEASURES)]
    energy = [m for m in measures if m not in tariff]
    bridge = s.bridge
    cooling_kwh_yr = float(bridge["annual_tod_measure_kwh"])
    total_30d = tn["summary"]["kwh_saved"] * PER_30D_FROM_YEAR
    sched_30d = cooling_kwh_yr * PER_30D_FROM_YEAR
    twin_kwh, twin_rs = money["run_rate_kwh_30d"], money["run_rate_rs_30d"]
    energy_rs_30d = sum(m["rs_saved"] for m in energy) * PER_30D_FROM_YEAR
    tod_r1 = next((m["kwh_saved"] for m in s.round1["measures"] if m["measure"].startswith("ToD")), 0.0)
    cooling_item = next((i for i in bridge["items"] if i["item"].startswith("Cooling")), None)
    return dict(scenario="tn_ht", period="per 30 days (annual model x 30/365; twin per usable day x 30)",
        modelled_kwh_30d=total_30d, modelled_operational_kwh_30d=total_30d - sched_30d, modelled_scheduling_cooling_kwh_30d=sched_30d,
        verified_kwh_30d=twin_kwh, verified_share=twin_kwh / total_30d if total_30d else None,
        verified_share_of_operational=twin_kwh / (total_30d - sched_30d) if total_30d - sched_30d else None,
        energy_measures_rs_30d_modelled=energy_rs_30d, verified_rs_30d=twin_rs, days=money["days"],
        # Legacy names (same per-30-day values).
        modelled_kwh_month=total_30d, verified_kwh_month=twin_kwh, energy_measures_rs_month_modelled=energy_rs_30d, verified_rs_month=twin_rs,
        scheduling_cooling_interaction_kwh_yr=dict(round1=tod_r1, tn_ht=cooling_kwh_yr),
        scheduling_cooling_interaction_rs_yr=cooling_item["rs_yr"] if cooling_item else None,
        tariff_measures=[dict(measure=m["measure"], rs_30d_modelled=m["rs_saved"] * PER_30D_FROM_YEAR, rs_month_modelled=m["rs_saved"] * PER_30D_FROM_YEAR,
                              verified_by=next(v for k, v in TARIFF_MEASURES.items() if m["measure"].startswith(k)), provenance="modelled") for m in tariff],
        note=("The annual model is the TN-tariff scenario at full, sustained adoption. The twin's reporting period keeps realistic slippage "
              "(the compressor is left on about one night in ten, holding time still varies), so the whole-facility estimate is below the model. "
              "ToD shifting and PF correction change the bill rather than the kWh, so they are checked from the tariff bands and the bill, not by this regression. "
              f"Scheduling also moves the cooling run window: on the TN plan that is {cooling_kwh_yr:,.0f} kWh/yr "
              f"({sched_30d:,.0f} kWh per 30 days), counted under scheduling, not cooling (in the legacy Round-1 reproduction it was {tod_r1:,.0f} kWh/yr)."),
        provenance="modelled")


# ---------------------------------------------------------------- carbon

def _product_key(s, product):
    if product in (None, "", "default"):
        return s.cfg.carbon.default_product
    if product not in s.cfg.carbon.products:
        raise ValueError(f"Unknown product {product!r}; use one of {sorted(s.cfg.carbon.products)}")
    return product


def carbon_products(s):
    return [dict(p, provenance="assumption") for p in carbon.products(s.cfg)]


PERIOD_LABELS = {"last_30d": "Last 30 full days", "baseline": "Baseline phase (full days)", "reporting": "Reporting phase (full days)"}


def _period_bounds(s, now, period):
    """Worksheet periods on full closed days only (R2K13a, R2SOL17): the page, the
    PDF and the share link regenerate identically for one clock and data revision."""
    first = s.dataset.readings.index[0]
    if period == "last_30d":
        lo, hi = carbon.closed_day_period(now, 30, TZ)
        return max(lo, first), hi
    dates = s.dataset.phases.loc[s.dataset.phases.phase == period, "date"]
    return pd.Timestamp(dates.iloc[0], tz=TZ), min(now.normalize(), pd.Timestamp(dates.iloc[-1], tz=TZ) + pd.Timedelta(days=1))


def passport_object(s, now, period="last_30d", product="default"):
    key = _product_key(s, product)
    grade = s.cfg.carbon.products[key]["grade"]
    h = visible_heats(s, now)
    lo, hi = _period_bounds(s, now, period)
    if hi <= lo:
        return None, h.iloc[:0], lo, hi
    crossing = s.heats.loc[(s.heats.start < hi) & (s.heats.end > hi)]
    if len(crossing):
        hi = crossing.start.min()
    selected = h.loc[(h.start >= lo) & (h.end <= hi)]
    if not (carbon.product_heats(selected, s.cfg).grade == grade).any():
        return None, selected, lo, hi
    return carbon.passport(selected, readings(s, hi, lo), s.cfg, lo, hi, product_key=key, data_revision=s.revision), selected, lo, hi


def share_link(s, now, period, key):
    """The PDF link for exactly this worksheet: same period, clock and data revision."""
    from urllib.parse import urlencode
    query = urlencode(dict(period=period, product=key, at=now.isoformat(), data_revision=s.revision))
    return dict(pdf_url=f"/api/carbon/passport.pdf?{query}", json_url=f"/api/carbon/passport?{query}",
                at=now.isoformat(), data_revision=s.revision, period=period, product=key,
                note="Pinned: the PDF and JSON at this link use the same full-day period, clock and data revision as this page.")


def passport(s, now, period="last_30d", product="default"):
    key = _product_key(s, product)
    info = s.cfg.carbon.products[key]
    p, h, lo, hi = passport_object(s, now, period, key)
    if p is None:
        # Empty historical periods are represented honestly, including required fields.
        result = {f.name: None for f in fields(carbon.CarbonPassport)}
        result.update(product=f"{info['product']}, CN {info['cn_code']}", cn_code=info["cn_code"], cbam_covered=carbon.is_cbam_covered(info["cn_code"], s.cfg),
                      installation=s.cfg.plant.name, period_start=lo.isoformat(), period_end=hi.isoformat(), good_t=0, data_quality={},
                      notes=["No complete matched heats of this grade in this period.",
                             *(x["reason"] for x in carbon.excluded_heats(h, s.cfg) if x["grade"] == info["grade"])], provenance="simulated", product_key=key, grade=info["grade"],
                      title=carbon.WORKSHEET_TITLE, coverage={}, grid_ef_source=s.cfg.carbon.grid_ef_source,
                      grid_ef_t_per_mwh=s.cfg.carbon.grid_ef_t_per_mwh)
        emissions = pd.DataFrame()
    else:
        result = p.to_dict()
        emissions = carbon.heat_emissions(h, readings(s, hi, lo), s.cfg)
        emissions = emissions.loc[emissions.grade == info["grade"]]
    monthly = []
    if len(emissions):
        for month, group in emissions.groupby("month"):
            good = group.good_t.sum()
            monthly.append(dict(month=month, t_co2_per_t_good=group.total_t.sum() / good, cbam_embedded_t_co2_per_t=group.cbam_embedded_t.sum() / good,
                                other_upstream_t_co2_per_t=group.other_upstream_t.sum() / good, kwh_per_t=(group.kwh_furnace + group.kwh_aux_alloc).sum() / good,
                                heats=len(group), basis="Auxiliary energy and LPG allocated within this month", provenance="simulated"))
    result.update(period=period, period_label=f"{PERIOD_LABELS.get(period, period)}: {lo:%d %b %Y} 00:00 to {hi:%d %b %Y %H:%M} IST (end exclusive)",
                  share=share_link(s, now, period, key))
    result.update(heats=jsonsafe(emissions[["heat_id", "grade", "t_co2_per_t_good"]]) if len(emissions) else [], monthly=monthly, trend=carbon_trend(s, now, key),
        cbam=dict(covered=result["cbam_covered"], cn_code=result["cn_code"], note="Direct + CBAM precursors (pig iron) only; FeSi/FeSiMg and electricity reported separately. Illustrative, unverified worksheet."),
        buyer_scope3_t_co2_per_t=result.get("total_t_co2_per_t"))
    return result


def carbon_trend(s, now, product=None):
    """Weekly product intensity over all visible data, Monday-aligned.

    Weeks never split a heat (melting stops before midnight). Partial weeks with
    fewer than 3 production days are dropped: a weekend's idle energy spread over
    a handful of heats would show a spike that is an allocation artefact.
    """
    key = _product_key(s, product)
    grade = s.cfg.carbon.products[key]["grade"]

    def build():
        h = visible_heats(s, now)
        r = readings(s, now)
        if r.empty or h.empty:
            return []
        phases = s.dataset.phases.assign(date=pd.to_datetime(s.dataset.phases.date).dt.date).set_index("date").phase
        first = r.index[0].normalize()
        lo = first + pd.Timedelta(days=(7 - first.weekday()) % 7)
        out = []
        while lo < now:
            hi = min(lo + pd.Timedelta(days=7), now)
            week_h = h.loc[(h.start >= lo) & (h.start < hi)]
            if week_h.start.dt.normalize().nunique() >= 3:
                e = carbon.heat_emissions(week_h, r.loc[(r.index >= lo) & (r.index < hi)], s.cfg)
                e = e.loc[e.grade == grade] if len(e) else e
                good = e.good_t.sum() if len(e) else 0
                if good > 0:
                    days = [d for d in pd.date_range(lo, hi - pd.Timedelta(minutes=1), freq="D").date if d in phases.index]
                    phase = pd.Series([phases[d] for d in days]).mode().iloc[0] if days else None
                    out.append(dict(week_start=str(lo.date()), phase=phase, t_co2_per_t_good=e.total_t.sum() / good,
                        cbam_embedded_t_co2_per_t=e.cbam_embedded_t.sum() / good, other_upstream_t_co2_per_t=e.other_upstream_t.sum() / good,
                        kwh_per_t=(e.kwh_furnace + e.kwh_aux_alloc).sum() / good,
                        heats=len(e), partial=bool(hi < lo + pd.Timedelta(days=7)), provenance="simulated"))
            lo += pd.Timedelta(days=7)
        return out
    return s.cached(("carbon_trend", now, key), build)


# ---------------------------------------------------------------- overview

def _ratio(frame, num, den):
    total = float(frame[den].sum()) if len(frame) else 0.0
    return float(frame[num].sum()) / total if total > 0 else None


def _plan_overlay(s, now, sched, week):
    """Planned furnace load from today's MILP plan + historical base, 15-min, after now."""
    day_index = pd.date_range(now.normalize(), now.normalize() + pd.Timedelta(days=1), inclusive="left", freq="1min")
    furnace = pd.Series(0.0, index=day_index)
    if sched["day"] == str(now.date()):
        slot = sched["inputs"]["slot_minutes"]
        profile = sched["heat_cycle"]["profile_kw"]
        for start in sched["result"]["starts"]:
            t0 = pd.Timestamp(start).tz_convert(TZ)
            for j, kw in enumerate(profile):
                a = t0 + pd.Timedelta(minutes=j * slot)
                furnace.loc[(furnace.index >= a) & (furnace.index < a + pd.Timedelta(minutes=slot))] += kw
    planned = furnace.resample("15min").mean()
    historic_base = (week.incomer_kw - week.furnace).clip(lower=0).groupby(week.index.hour * 4 + week.index.minute // 15).mean()
    return [dict(ts=t.isoformat(), plan_kw=float(planned.iloc[i] + historic_base.get(i, 0)), furnace_plan_kw=float(planned.iloc[i]), provenance="modelled")
            for i, t in enumerate(planned.index) if t > now]


def _paired_pf(frame):
    """Energy-weighted power factor using only minutes with both kW and kvar finite."""
    if frame is None or frame.empty:
        return None
    kw = frame["incomer_kw"].to_numpy(dtype=float)
    kvar = frame["incomer_kvar"].to_numpy(dtype=float)
    valid = np.isfinite(kw) & (kw >= 0) & np.isfinite(kvar)
    if not valid.any():
        return None
    kva_sum = float(np.hypot(kw[valid], kvar[valid]).sum())
    return float(kw[valid].sum() / kva_sum) if kva_sum > 0 else None


def overview(s, now, session=DEFAULT_SESSION):
    # Actions are overlaid after retrieving the cached numeric payload.
    def build():
        d = daily_visible(s, now)
        h = visible_heats(s, now)
        today_h = h.loc[h.start >= now.normalize()]
        # Comparable windows: complete production days that pass the M&V data gate
        # (zero unresolved incomer minutes and every detected heat weighed), ratio
        # of sums on both sides. Whole reporting period is primary; last 7 eligible
        # production days is kept as a second number.
        complete = _attach_unresolved(s, now, d.loc[d.date < now.date()])
        usable_mask, _ = mv.coverage_gate(complete)
        usable = complete.loc[usable_mask] if len(complete) else complete
        baseline = usable.loc[(usable.phase == "baseline") & usable.production_day]
        baseline_sec = _ratio(baseline, "kwh", "good_t")
        rep_prod = usable.loc[(usable.phase == "reporting") & usable.production_day]
        sec = _ratio(rep_prod, "kwh", "good_t")
        recent = usable.loc[usable.production_day].tail(7)
        sec_last_7d = _ratio(recent, "kwh", "good_t")
        peak_kwh = lambda f: (f.peak_share * f.kwh)
        recent_peak = float(peak_kwh(recent).sum() / recent.kwh.sum()) if len(recent) and recent.kwh.sum() else None
        base_peak = float(peak_kwh(baseline).sum() / baseline.kwh.sum()) if len(baseline) and baseline.kwh.sum() else None
        week = readings(s, now, now - pd.Timedelta(days=7))
        pf = _paired_pf(week)
        base_dates = d.loc[d.phase == "baseline", "date"]
        base_r = readings(s, now, pd.Timestamp(base_dates.min(), tz=TZ)) if len(base_dates) else week.iloc[:0]
        base_r = base_r.loc[base_r.index < pd.Timestamp(base_dates.max(), tz=TZ) + pd.Timedelta(days=1)] if len(base_r) else base_r
        pf_base = _paired_pf(base_r)
        pp = passport(s, now)
        pp_base = passport(s, now, "baseline")
        mvdata = mv_response(s, now)
        saving = mvdata["verified_saving_rs_month"]
        savings = saving / 100000 if saving is not None else None
        vw = mvdata["verified_window"]
        fu = vw.get("uncertainty_pct_90")

        def fmt(value, digits=3):
            return f"{value:.{digits}f}" if value is not None and np.isfinite(value) else "\u2014"

        def tile(id, label, value, unit, context, delta="", good=None, digits=1):
            ok = value is not None and np.isfinite(value)
            return dict(id=id, label=label, value=value if ok else None, unit=unit, display=f"{value:,.{digits}f}" if ok else "\u2014", delta_label=delta, delta_good=good, context=context, provenance="simulated")
        improvement = 1 - sec / baseline_sec if sec is not None and baseline_sec else None
        improvement_7d = 1 - sec_last_7d / baseline_sec if sec_last_7d is not None and baseline_sec else None
        sec_context = (
            f"All {len(rep_prod)} eligible reporting production days vs {len(baseline)} baseline ({baseline_sec:,.0f} kWh/t, ratio of sums). "
            f"Last 7 full production days: {sec_last_7d:,.0f} kWh/t ({improvement_7d:.1%} better)."
            if baseline_sec and sec is not None and sec_last_7d is not None else
            (f"Last 7 full production days: {sec_last_7d:,.0f} kWh/t." if sec_last_7d is not None else "Last 7 full production days.")
        )
        carbon_now, carbon_base = pp.get("total_t_co2_per_t"), pp_base.get("total_t_co2_per_t")
        money = mvdata.get("money")
        # R2-D6: the measured value over the usable days, labelled with the day count;
        # the 30-day equivalent in the context; the band only in kWh.
        savings_label = f"Estimated savings on twin, {money['days']} usable days" if money else "Estimated savings on twin"
        savings_context = (f"Estimated value of avoided electricity on {money['days']} usable reporting days to {vw['end']} (today excluded); "
                           f"30-day equivalent \u20b9{money['run_rate_rs_30d'] / 1e5:,.2f} lakh. {mvdata['exclusions']['text']}."
                           if money else
                           "Insufficient data: no complete reporting-period days with enough meter coverage yet.")
        kwh_delta = (f"{money['measured_kwh']:,.0f} kWh; 90% range {money['kwh_range_90']['low']:,.0f}\u2013{money['kwh_range_90']['high']:,.0f} kWh"
                     if money and money["kwh_range_90"]["low"] is not None else "")
        sec_tile = tile("sec", "Energy per tonne good castings", sec, "kWh/t", sec_context, f"{improvement:.1%} better" if improvement is not None else "Insufficient production", improvement >= 0 if improvement is not None else None, 0)
        sec_tile.update(
            secondary_value=sec_last_7d,
            secondary_label="Last 7 full production days",
            secondary_improvement_pct=improvement_7d,
            days=int(len(rep_prod)),
            baseline_days=int(len(baseline)),
        )
        kpis = [sec_tile,
            tile("savings_month", savings_label, savings, "\u20b9 lakh", savings_context, kwh_delta),
            tile("peak_share", "Peak-band energy share (kWh)", recent_peak * 100 if recent_peak is not None else None, "%",
                 f"Last 7 full production days, kWh in {s.cfg.tariff.name} peak bands; baseline production days {base_peak:.1%}." if base_peak is not None else "Last 7 full production days.", digits=1),
            tile("carbon", "Carbon intensity", carbon_now, "tCO\u2082/t", f"{PERIOD_LABELS['last_30d']}, {pp.get('grade') or ''} worksheet: CBAM embedded {fmt(pp.get('cbam_embedded_t_co2_per_t'))} + other upstream {fmt(pp.get('other_upstream_t_co2_per_t'))} + electricity {fmt(pp.get('indirect_t_co2_per_t'))}.", f"was {carbon_base:.3f}" if carbon_now is not None and carbon_base is not None else "", bool(carbon_now <= carbon_base) if carbon_now is not None and carbon_base is not None else None, digits=3),
            tile("pf", "Power factor", pf, "", f"Energy-weighted PF (paired kW and kvar minutes), last 7 days. {s.cfg.tariff.name}: no charge until PF < {s.cfg.tariff.pf_penalty_below:.2f}." if s.cfg.tariff.pf_penalty_below else "Energy-weighted PF (paired kW and kvar minutes), last 7 days.", f"was {pf_base:.3f}" if pf is not None and pf_base is not None else "", bool(pf >= pf_base) if pf is not None and pf_base is not None else None, digits=3)]
        if recent_peak is not None and base_peak is not None:
            kpis[2].update(delta_label=f"{(base_peak - recent_peak) * 100:.1f} pp lower", delta_good=bool(recent_peak <= base_peak))
        load = readings(s, now, now.normalize()).resample("15min").mean()
        actual = pd.DataFrame(dict(incomer_kw=load.incomer_kw, furnace_kw=load.furnace, other_kw=load.incomer_kw - load.furnace))
        sched = schedule(s, now, day=now.date())
        plan = _plan_overlay(s, now, sched, week)
        today_findings = findings(s, now, "today")
        health = detectives.machine_health(readings(s, now), s.cfg, max(s.dataset.readings.index[0], now - pd.Timedelta(days=1)), now, heats=h) if len(week) else [dict(channel=c, label=CHANNEL_LABELS[c], status="warning", note="No observations before the replay clock.") for c in CHANNELS]
        r = sched["result"]
        saving_day = r["saving_rs"] if sched["reference"]["feasible"] and r["saving_rs"] is not None and np.isfinite(r["saving_rs"]) else None
        pfa = pf_assumption(s.cfg)
        sec_comparison = dict(
            primary=dict(window="reporting", value=sec, baseline_value=baseline_sec, improvement_pct=improvement,
                         days=int(len(rep_prod)), baseline_days=int(len(baseline))),
            last_7d=dict(window="last_7_production_days", value=sec_last_7d, baseline_value=baseline_sec,
                         improvement_pct=improvement_7d, days=int(len(recent)), baseline_days=int(len(baseline))),
            provenance="simulated",
        )
        return dict(now=now.isoformat(), date=str(now.date()), kpis=kpis, sec_comparison=sec_comparison,
            uncounted_days=mvdata.get("uncounted_days", []),
            lead_heat=lead_heat(s, now, sec, baseline_sec),
            load=dict(resolution="15min", points=points(actual), plan=plan, bands=bands(now.date(), s.cfg), contract_demand_kw=pfa["contract_demand_kw"],
                      contract_demand_pf=pfa["power_factor"], contract_demand_basis=pfa["basis"], provenance="simulated", plan_provenance="modelled",
                      plan_source="Today's MILP plan (planning heat cycle) plus the last 7 days' mean non-furnace load"),
            annotations=_annotations(today_findings, now),
            heats_today=dict(done=len(today_h), planned=sched["inputs"]["n_heats"] if sched["day"] == str(now.date()) else 0, in_peak=sum(_in_peak(row, s.cfg) for row in today_h.itertuples()), provenance="simulated"),
            actions=[], machine_health=health,
            schedule=dict(plan_id=sched["plan_id"], day=sched["day"], day_label=sched["day_label"], is_today=sched["day"] == str(now.date()), baseline=r["baseline_starts"], optimised=r["starts"],
                          reference_feasible=sched["reference"]["feasible"], saving_rs_day=saving_day, heats_moved_out_of_peak=r["heats_moved_out_of_peak"],
                          heat_minutes=sched["inputs"]["heat_minutes"], slot_minutes=sched["inputs"]["slot_minutes"],
                          napkin=(sched.get("explanation") or {}).get("napkin"), provenance="modelled"),
            passport=dict(actual_t_co2_per_t=pp.get("total_t_co2_per_t"), cbam_embedded_t_co2_per_t=pp.get("cbam_embedded_t_co2_per_t"), indirect_t_co2_per_t=pp.get("indirect_t_co2_per_t"),
                          other_upstream_t_co2_per_t=pp.get("other_upstream_t_co2_per_t"), product=pp.get("product"), status_label="Simulated \u00b7 unverified", provenance="simulated"))
    result = dict(s.cached(("overview", now), build))
    result["actions"] = ranked(s, now, session=session)
    result["action_totals"] = actions(s, now, session=session)["totals"]
    return result


HOLD_SCENARIO_NOTE = "In this scenario the twin injected a mould delay; the supervisor checks the cause."


def baseline_site_sec(s, now):
    """Baseline-phase site kWh per good tonne: complete production days that pass the
    M&V data gate, ratio of sums. The same basis as the Overview tile, so the bot's
    brief and the dashboard show one baseline."""
    d = daily_visible(s, now)
    complete = _attach_unresolved(s, now, d.loc[d.date < now.date()])
    if not len(complete):
        return None
    usable_mask, _ = mv.coverage_gate(complete)
    usable = complete.loc[usable_mask]
    return _ratio(usable.loc[(usable.phase == "baseline") & usable.production_day], "kwh", "good_t")


def lead_heat(s, now, site_sec=None, baseline_sec=None):
    """The Overview lead card (R2-D19): the scripted long-hold heat as the app sees it.

    The detected, log-matched heat closest to the twin's scripted H2 start, once it
    has ended: its hold window, kWh and kWh/t against the grade practice target,
    the holding excess priced on this event (furnace kW in the excess-holding
    evidence window x the minute's ToD rate) and the cause's monthly estimate (the
    grouped action card's trailing 28-day price). ``None`` before it is visible.
    """
    info = getattr(s, "demo_heat", None)
    if not info:
        return None
    h = visible_heats(s, now)
    if h.empty:
        return None
    start = pd.Timestamp(info["start"])
    gap = (h.start - start).abs()
    if gap.min() > pd.Timedelta(minutes=10):
        return None
    row = h.loc[gap.idxmin()]
    cfg = s.cfg
    target = cfg.heat_targets.practice_sec_kwh_per_t.get(row.grade) if isinstance(row.grade, str) else None
    thresholds = detectives.hold_thresholds(cfg)
    found = [f for f in findings(s, now, "24h") if f["detective"] == "furnace_holding"]
    finding, windows = None, []
    for f in found:
        spans = [e for e in f["evidence"] if e.get("heat_id") == row.heat_id]
        if spans:
            finding, windows = f, spans
    excess_kwh = excess_rs = cause = None
    if windows:
        unit = cfg.tariff.unit_factor(cfg.urjalens.power_factor)
        excess_kwh = excess_rs = 0.0
        for e in windows:
            r = readings(s, min(now, pd.Timestamp(e["end"])), pd.Timestamp(e["start"]))
            excess_kwh += float(r.furnace.sum() / 60)
            excess_rs += float((r.furnace * rate_rs_per_unit(r.index, cfg.tariff) * unit).sum() / 60)
        card = next((c for c in detectives.group_findings(found) if c["root_cause"] == finding["root_cause"]), None)
        cause = card["rs_per_month"] if card else finding["rs_per_month"]
    sec = float(row.sec_kwh_per_t) if pd.notna(row.sec_kwh_per_t) else None
    text = (f"Heat {row.heat_id}: hold {row.hold_min:.0f} min vs {thresholds['practice_hold_min']:g} min practice; "
            f"{row.kwh:,.0f} kWh" + (f", {sec:,.0f} kWh/t vs {row.grade} practice target {target:,.0f}" if sec and target else "")
            + (f"; Rs {excess_rs:,.0f} of holding excess on this heat, about Rs {cause:,.0f}/month for the cause if it recurs" if excess_rs is not None else "")
            + ".")
    return jsonsafe(dict(heat_id=row.heat_id, heat_no=heat_number(row.heat_no), grade=row.grade if isinstance(row.grade, str) else None,
        start=row.start.isoformat(), hold_start=row.melt_end.isoformat(), hold_end=row.end.isoformat(), hold_min=float(row.hold_min),
        practice_hold_min=thresholds["practice_hold_min"], kwh=float(row.kwh), tonnes=row.tonnes, sec_kwh_per_t=sec,
        target_sec_kwh_per_t=target, excess_kwh=excess_kwh, excess_rs=excess_rs,
        excess_windows=[dict(start=e["start"], end=e["end"], kwh=e.get("kwh")) for e in windows],
        cause_rs_per_month=cause, action_id=finding["id"] if finding else None, owner_role="production",
        site_sec_kwh_per_t_good=site_sec, baseline_site_sec_kwh_per_t_good=baseline_sec,
        excess_basis="Furnace kW in the holding-excess window (after the practice hold) x each minute's ToD energy rate",
        cause_basis="The grouped action card's price: the latest occurrence's trailing 28-day estimate",
        text=text, scenario_note=HOLD_SCENARIO_NOTE, provenance="simulated"))


def _span(plan):
    starts = plan["result"]["starts"]
    if not starts:
        return "the shift start"
    first = pd.Timestamp(starts[0]).tz_convert(TZ)
    last = pd.Timestamp(starts[-1]).tz_convert(TZ) + pd.Timedelta(minutes=plan["inputs"]["heat_minutes"])
    return f"{first:%H:%M} to {last:%H:%M}"


def _annotations(today_findings, now, k=4):
    # The k most valuable root causes today, each marked once at its earliest
    # evidence window, then shown in time order.
    picked, roots = [], set()
    for f in sorted(today_findings, key=lambda f: f["rs_per_month"] * f["confidence"], reverse=True):
        starts = [pd.Timestamp(e["start"]) for e in f["evidence"] if pd.Timestamp(e["start"]) >= now.normalize()]
        if not starts or f["root_cause"] in roots or any(f["title"] == p["label"] for p in picked):
            continue
        roots.add(f["root_cause"])
        picked.append(dict(ts=min(starts).isoformat(), label=f["title"], kind={"risk": "risk", "question": "info"}.get(f.get("kind"), "waste")))
        if len(picked) == k:
            break
    return sorted(picked, key=lambda a: a["ts"])


def _in_peak(h, cfg):
    span = pd.date_range(h.start, h.end, freq="1min", inclusive="left")
    return bool(band_mask(span, cfg.tariff).any()) if len(span) else False


# ---------------------------------------------------------------- heats

def heat_number(value):
    if value is None or pd.isna(value):
        return None
    try:
        return int(str(value).rsplit("-", 1)[-1])
    except (TypeError, ValueError):
        return None


def heat_record(row, cfg):
    d = row.to_dict()
    d.update(heat_no=heat_number(row.heat_no), heat_ref=row.heat_no)
    flags = heat_flags(row, cfg)
    target = cfg.heat_targets.practice_sec_kwh_per_t.get(row.get("grade"))
    d.update(in_peak=_in_peak(row, cfg), shift="A" if row.start.hour < 14 else "B", flag=flags[0] if flags else None, flags=flags,
             target_sec_kwh_per_t=target, melt_benchmark_kwh_per_t=cfg.twin.melt_kwh_per_t.get(row.get("grade")), provenance="simulated")
    return jsonsafe(d)


def detection_scores(h, truth):
    # The engine reports *_pct errors in percent; the API contract (README §4)
    # keeps every *_pct field a fraction, so 0.06 % travels as 0.0006.
    score = heat_engine.score_detection(h, truth)
    return {k: (v / 100 if k.endswith("_pct") and v is not None and np.isfinite(v) else v) for k, v in score.items()}


def heats(s, now, start, end):
    h = visible_heats(s, now)
    selected = h.loc[(h.start >= start) & (h.start < end)]
    targets = s.cfg.heat_targets

    # Averages leave out heats flagged as possible merges or split fragments; the table still lists them.
    def clean(frame):
        bench = frame.grade.map(s.cfg.twin.melt_kwh_per_t)
        suspect = ((frame.sec_kwh_per_t > targets.merged_sec_ratio * bench)
                   | (frame.sec_kwh_per_t < heat_engine.SPLIT_SEC_RATIO * bench))
        return frame.loc[~suspect.fillna(False)]
    stats = clean(selected)
    def ratio(v):
        v = v.dropna(subset=["tonnes"])
        return float(v.kwh.sum() / v.tonnes.sum()) if v.tonnes.sum() else None
    by_grade = [dict(grade=g, heats=len(v), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), sec_kwh_per_t=ratio(v),
                     target_sec_kwh_per_t=targets.practice_sec_kwh_per_t.get(g), melt_benchmark_kwh_per_t=s.cfg.twin.melt_kwh_per_t.get(g),
                     target_basis="Furnace practice target (kWh/t liquid); the melt benchmark is melting energy only", provenance="simulated")
                for g, v in stats.groupby("grade")]
    shifts = stats.assign(shift=np.where(stats.start.dt.hour < 14, "A", "B"))
    by_shift = [dict(shift=g, heats=len(v), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), mean_hold_min=v.hold_min.mean(), provenance="simulated") for g, v in shifts.groupby("shift")]
    hc = clean(h)
    trend = [dict(date=str(day), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), mean_hold_min=v.hold_min.mean(), heats=len(v), provenance="simulated") for day, v in hc.groupby(hc.start.dt.date)]
    truth = s.dataset.truth_heats.loc[s.dataset.truth_heats.end <= now]
    detection = detection_scores(h, truth)
    records = [heat_record(row, s.cfg) for _, row in selected.iterrows()]
    flag_counts = {}
    for record in records:
        for flag in record["flags"]:
            flag_counts[flag] = flag_counts.get(flag, 0) + 1
    rules = dict(long_hold_min=targets.long_hold_min, high_sec_ratio=targets.high_sec_ratio, merged_sec_ratio=targets.merged_sec_ratio, provenance="assumption")
    return dict(heats=records, by_grade=by_grade, by_shift=by_shift, trend=trend, flag_counts=flag_counts, flag_rules=rules, detection={**detection, "provenance": "simulated"}, provenance="simulated")


def heat_detail(s, now, heat_id):
    h = visible_heats(s, now)
    found = h.loc[h.heat_id == heat_id]
    if found.empty:
        return None
    row = found.iloc[0]
    following = s.heats.loc[(s.heats.start > row.end) & (s.heats.start <= now)]
    end = min(now, row.end + pd.Timedelta(minutes=8), following.start.min() if len(following) else now)
    r = readings(s, end, row.start)
    high = r.loc[r.furnace > s.cfg.plant.furnace_power_kw * .5]
    ramp_end = min(row.melt_end, high.index[0] if len(high) else row.start + pd.Timedelta(minutes=2))
    phases = [dict(name=n, start=a.isoformat(), end=b.isoformat()) for n, a, b in [("ramp", row.start, ramp_end), ("melt", ramp_end, row.melt_end), ("hold", row.melt_end, row.end), ("tap", row.end, end)]]
    target = s.cfg.heat_targets.practice_sec_kwh_per_t.get(row.grade)
    waste = max(0, row.kwh - target * row.tonnes) if target and pd.notna(row.tonnes) else None
    unit = s.cfg.tariff.unit_factor(s.cfg.urjalens.power_factor)
    return dict(heat=heat_record(row, s.cfg), trace=points(r[["furnace"]].rename(columns={"furnace": "furnace_kw"})), phases=phases,
        benchmark_sec_kwh_per_t=target, melt_benchmark_kwh_per_t=s.cfg.twin.melt_kwh_per_t.get(row.grade), waste_kwh=waste,
        waste_rs=waste * s.cfg.tariff.energy_rs_per_unit * unit if waste is not None else None,
        waste_basis="kWh above the grade's furnace practice target x tonnes, at the base energy rate", provenance="simulated")


def timeseries(s, now, channels, start, end, res):
    r = readings(s, min(now, end), start)[channels]
    resolutions = ["1min", "15min", "1h", "1d"]
    while True:
        frame = aggregate.to_resolution(r, res)
        if len(frame) <= 5000 or res == "1d":
            break
        res = resolutions[resolutions.index(res) + 1]
    return dict(resolution=res, columns=channels, points=points(frame), provenance="simulated")


# ---------------------------------------------------------------- renewables

ROOF_LABEL = "best tested size at the assumed roof limit"


def _selected_row(solar, chosen):
    row = dict(next(row for row in solar["rows"] if np.isclose(row["kwp"], chosen)))
    if row.get("at_roof_limit"):
        row["label"] = ROOF_LABEL
    row.setdefault("provenance", "modelled")
    row["zero_export"] = {**row.get("zero_export", {}), "provenance": "modelled"}
    return row


def _renewable_options(s):
    """Open access after the recommended rooftop system, and the TNPDCL green tariff (owner option)."""
    after = s.open_access_after_rooftop
    keep = ("rooftop_kwp", "covered_kwh_yr", "grid_rs_per_kwh", "break_even_generator_rs_per_kwh",
            "break_even_generator_with_as_rs_per_kwh", "co2", "residual_note", "coverage_share", "dispatch")
    return dict(open_access_after_rooftop=dict({k: after.get(k) for k in keep}, provenance="modelled"),
                green_tariff=annual.owner_options(s.cfg, None, s.tn["urjalens"]["annual_kwh"])["green_tariff"],
                full_green_supply_note="Full green supply of the whole load is a separate hypothetical, not a dispatched case.")


def renewables_response(s, now, kwp=None, solar_share=None):
    key = ("renewables", now, kwp, solar_share)

    def build():
        r = readings(s, now)
        lo = max(s.dataset.readings.index[0], now.normalize() - pd.Timedelta(days=29))
        load = r.loc[(r.index >= lo) & (r.index < now.normalize()), "incomer_kw"].resample("15min").mean()
        if len(load) < 7 * 96:
            solar = dict(rows=[], recommended_kwp=None, roof_limit_kwp=s.cfg.solar.roof_area_m2 / s.cfg.solar.m2_per_kwp, assumptions=["At least 7 complete visible days required."], provenance="modelled")
            return dict(solar=solar, selected=None, day_profile=[], schedule_with_solar=dict(saving_rs_day_extra=None, optimised=[], status="unavailable"), open_access=s.open_access, **_renewable_options(s), fuel_switch=s.fuel_switch, water=s.water, provenance="modelled")
        missing_slots = int(load.isna().sum())
        load = load.fillna(load.groupby(load.index.hour * 60 + load.index.minute).transform("mean")).fillna(load.mean())
        sizes = None if kwp is None else np.r_[np.linspace(0, s.cfg.solar.roof_area_m2 / s.cfg.solar.m2_per_kwp, 21), kwp]
        solar = renewables.solar_sweep(load, s.cfg, sizes)
        solar["assumptions"].append(f"Representative modelled load: {missing_slots} missing slots filled using visible time-of-day means, solely for solar screening.")
        chosen = solar["recommended_kwp"] if kwp is None else kwp
        selected = _selected_row(solar, chosen)
        prod = daily_visible(s, now)
        dates = prod.loc[(prod.date < now.date()) & prod.production_day, "date"]
        typical = dates.iloc[-1] if len(dates) else load.index[-1].date()
        profile = load.loc[load.index.date == typical]
        solar_plan = schedule(s, now, {"solar_kwp": chosen})
        unaware = solar_plan.get("solar_unaware_cost_rs")
        cost = solar_plan["result"]["cost_rs"]
        synergy = unaware - cost if unaware is not None and cost is not None and np.isfinite(cost) else None
        share = solar_share
        if share is None:
            annual_load = float(load.mean()) * 8760
            share = min(1.0, selected["self_kwh"] / annual_load) if annual_load > 0 else 0.0
        if synergy is None:
            note = "Solar-aware plan unavailable: the comparison solve did not return a feasible plan."
        elif synergy >= 1:
            note = (f"Extra value of moving heats into solar hours, on top of the {chosen:,.0f} kWp system's own saving: the solar-aware plan's grid cost "
                    "compared with the regular plan's grid cost under the same PV output, for one day.")
        else:
            note = (f"No extra scheduling value: the regular plan already runs heats from {_span(solar_plan)}, so a solar-aware plan has nothing left to move. "
                    f"The {chosen:,.0f} kWp system's own saving above is the full solar benefit.")
        return dict(solar=solar, selected=selected, day_profile=points(pd.DataFrame(dict(load_kw=profile, pv_kw=renewables.pv_profile(profile.index, chosen, s.cfg)))),
            schedule_with_solar=dict(saving_rs_day_extra=synergy, optimised=solar_plan["result"]["starts"], solar_share=share, plan_id=solar_plan["plan_id"],
                                     status="ok" if synergy is not None else "unavailable", note=note, provenance="modelled"),
            open_access=s.open_access, **_renewable_options(s), fuel_switch=renewables.fuel_switch(s.cfg.plant.production_days_per_year * s.cfg.plant.heats_per_day * s.cfg.plant.tonnes_per_heat, s.cfg, solar_share=share), water=s.water, provenance="modelled")
    return s.cached(key, build)


# ---------------------------------------------------------------- impact

def _ladder(s, now):
    tn, r1, mc = s.tn, s.round1, s.mc
    mvdata = mv_response(s, now)
    money = mvdata.get("money")
    twin_value = money["annual_rs_yr"] if money else None
    conservative = money["conservative_rs_yr"] if money else None
    return [
        dict(key="round1_modelled", label="Legacy Round-1 reproduction (illustrative kVAh tariff)", value_rs_yr=r1["summary"]["bill_saved_rs"],
             low_rs_yr=r1["conservative"]["bill_saved_rs"], high_rs_yr=None,
             basis="Legacy Round-1 annual model, kept for reproducibility: kVAh billing, solar 09-17 x0.90, peak 18-22 x1.20, Rs 600/kVA on recorded MD, 0.72 t/MWh. Low = conservative scenario.", provenance="modelled"),
        dict(key="monte_carlo", label="Middle estimate (Monte Carlo P50, range P10-P90)", value_rs_yr=mc["bill_saved_rs"]["p50"], low_rs_yr=mc["bill_saved_rs"]["p10"],
             high_rs_yr=mc["bill_saved_rs"]["p90"], basis=f"{mc.get('label', '')} on the TN annual model; P50 shown with P10 and P90. {s.cfg.uncertainty.peak_multiplier_note}", provenance="modelled"),
        dict(key="tn_modelled", label="If every fix is kept up", value_rs_yr=tn["summary"]["bill_saved_rs"],
             low_rs_yr=tn["conservative"]["bill_saved_rs"], high_rs_yr=None,
             basis=f"Same annual model on {s.cfg.tariff.name}: kWh billing, peaks 06-10 and 18-22 x1.25, night x0.95, demand on max(MD, 1,710 kVA). Low = conservative scenario.", provenance="modelled"),
        dict(key="twin_estimated", label="Estimated on twin, annualised (calendar-weighted)", value_rs_yr=twin_value,
             low_rs_yr=conservative, high_rs_yr=None, sensitivity_rs_yr=conservative,
             sensitivity_label=money["conservative_label"] if money else None,
             basis=(f"Whole-facility regression on {money['days']} usable twin reporting days: {money['measured_label']}. "
                    + (f"{money['sample_mix']['summary']} " if money.get("sample_mix") else "")
                    + f"{money['annualisation']}. Low = excluded days earn nothing "
                    f"({money['days']}-day sum treated as a month). Energy only (ToD and PF bill effects excluded). "
                    "No rupee band: the 90% band is on kWh only." if money else "Insufficient data"),
             kwh_range_90=money["kwh_range_90"] if money else None, provenance="simulated"),
    ]


def _monthly_md(s, now):
    """Highest complete 15-minute MD (kVA) per calendar month, visible data only."""
    r = readings(s, now)
    if r.empty:
        return []
    t = s.cfg.tariff
    kva = aggregate.apparent_kva(r)
    blocks = kva.resample(f"{t.md_interval_min}min")
    md = blocks.mean().where(blocks.count() >= t.md_interval_min)
    first, last = r.index[0], now
    out = []
    for month, values in md.groupby(md.index.strftime("%Y-%m")):
        start = pd.Timestamp(f"{month}-01", tz=TZ)
        end = start + pd.offsets.MonthBegin(1)
        complete = bool(first <= start and end <= last)
        top = values.idxmax() if values.notna().any() else None
        out.append(dict(month=month, md_kva=float(values.max()) if top is not None else None,
                        md_at=top.isoformat() if top is not None else None, complete=complete))
    return out


def owner_options(s, now):
    """R2-D9 owner options, never in the headline: contract-demand right-sizing on the
    complete months (with the current month shown separately) and the green tariff."""
    def build():
        months = [m for m in _monthly_md(s, now) if m["md_kva"] is not None]
        complete = [m for m in months if m["complete"]]
        current = [m for m in months if not m["complete"] and m["month"] == f"{now:%Y-%m}"]
        tn_kwh = s.tn["urjalens"]["annual_kwh"]
        out = annual.owner_options(s.cfg, [m["md_kva"] for m in complete] if complete else None, tn_kwh)
        cd = out.get("contract_demand")
        if cd is not None:
            cd["months_used"] = [m["month"] for m in complete]
            cd["monthly_md"] = months
            if current:
                with_current = annual.owner_options(s.cfg, [m["md_kva"] for m in complete + current], tn_kwh)["contract_demand"]
                spike = current[0]
                cd["including_current_month"] = dict(with_current, months_used=[m["month"] for m in complete + current])
                cd["current_month_note"] = (
                    f"{spike['month']} to date (incomplete) includes a {spike['md_kva']:,.1f} kVA block at {spike['md_at'][:16].replace('T', ' ')} "
                    "(the twin's scripted demand spike). With it, any CD below that MD carries a levy risk for exceeding contracted demand; "
                    "the screen uses the complete months.")
        else:
            out["contract_demand_note"] = "No complete calendar month of visible data yet."
        out["green_tariff"] = dict(out["green_tariff"], basis_kwh="after-measures annual kWh of the TN annual model")
        return jsonsafe(out)
    return s.cached(("owner_options", now), build)


def impact(s, now=None):
    now = now if now is not None else s.now()
    scale = annual.scale_up(s.tn)

    def renamed(v):
        return dict(gwh_yr=v["gwh_saved"], t_co2_yr=v["t_co2_saved"], rs_crore_yr=v["rs_crore_saved"], kwh_saved_pct=v["kwh_saved_pct"],
                    bill_saved_pct=v["bill_saved_pct"], presentation=v.get("presentation"), provenance="modelled")
    scenarios = [annual.scenario_row("tn_ht", f"{s.cfg.tariff.name}, if every fix is kept up", s.tn, s.cfg),
                 annual.scenario_row("round1", "Legacy Round-1 reproduction (illustrative tariff)", s.round1, round1_config(s.cfg))]
    summary = s.tn["summary"]
    scenarios[0].update(payback_months_all_in=summary["payback_months_all_capex"],
                        payback_months_savings_bundle=summary.get("payback_months_savings_bundle"))
    mvdata = mv_response(s, now)
    tod = next((m for m in s.tn_proposed["measures"] if m["measure"].startswith("ToD")), None)
    return dict(scenarios=scenarios, round1=s.round1, tn=s.tn, measures=s.tn["measures"],
                scenarios_measures=dict(tn_ht=s.tn["measures"], round1=s.round1["measures"]),
                capex=s.tn.get("capex") or s.cfg.commercials.capex_table(),
                paybacks=dict(all_in_months=summary["payback_months_all_capex"], savings_bundle_months=summary.get("payback_months_savings_bundle"),
                              conservative_all_in_months=s.tn["conservative"].get("payback_months_all_capex"),
                              basis=f"{summary.get('payback_basis')} These paybacks assume every fix is kept up; the middle estimate is monte_carlo.payback_months_all_capex.p50.", headline="all_in_months", provenance="modelled"),
                payback_scenarios=annual.payback_scenarios(s.cfg, s.tn),
                largest_measure=s.tn.get("largest_measure"),
                furnace_physics=s.tn.get("furnace_physics"),
                commercials=mvdata.get("commercials"),
                bridge=s.bridge, cooling_after_run=s.cooling_sensitivity,
                proposed_bands=dict(s.tn_proposed, bill_saved_rs=s.tn_proposed["summary"]["bill_saved_rs"],
                                    tod_measure_rs=tod["rs_saved"] if tod else None,
                                    label="Proposed TN peak bands (06-08, 17-24; night 00-05), not ordered: scenario only"),
                owner_options=owner_options(s, now),
                monte_carlo=dict(s.mc, peak_multiplier_note=s.cfg.uncertainty.peak_multiplier_note), tornado=s.tornado, ladder=_ladder(s, now),
                # User-facing text: the 2 GWh average-plant figure is an assumption (its origin is not a label).
                scale=dict(plants=scale["plants"], avg_plant_gwh=scale["avg_plant_gwh"], **renamed(scale["base"]),
                           method=scale["method"].replace(" (Round-1 method, assumption)", " (assumption)"),
                           label=scale.get("label"), conservative=renamed(scale["conservative"])),
                provenance="modelled")


# ---------------------------------------------------------------- bill

def bill(s, now, month=None):
    """Month-to-date (or a past month's) bill from visible incomer data.

    All amounts, kWh by band, coverage and status come from the engine's
    ``tariff.monthly_bill`` (60 s cadence, MD only from complete 15-minute blocks).
    A month without any observation is reported as ``no_observations`` with null
    amounts instead of a demand-floor bill.
    """
    if month is None:
        start = now.normalize().replace(day=1)
    else:
        start = pd.Timestamp(f"{month}-01", tz=TZ)
    end = min(now, start + pd.offsets.MonthBegin(1))
    r = readings(s, end, start)
    t = s.cfg.tariff
    expected_minutes = max(0, int((end - start).total_seconds() // 60))
    common = dict(month=start.strftime("%Y-%m"), tariff_name=t.name, billing_unit=t.billing_unit,
                  band_multipliers={b: m for b, _, _, m in t.bands}, electricity_tax_included=False,
                  expected_minutes=expected_minutes, provenance="simulated")
    b = monthly_bill(r, t, s.cfg.plant.contract_demand_kva, period_start=start, period_end=end) if len(r) else None
    observed = int(b["coverage"]["valid_samples"]) if b else 0
    if not observed:
        return dict(common, status="no_observations", days=0, observed_minutes=0, coverage=0.0 if expected_minutes else None,
                    coverage_detail=b["coverage"] if b else None, kwh=None, kvah=None, md_kva=None, billable_kva=None,
                    floor_kva=t.floor_kva(s.cfg.plant.contract_demand_kva), pf=None, energy_rs=None, demand_rs=None,
                    pf_penalty_rs=None, total_rs=None, kwh_by_band={k: None for k in ("peak", "normal", "night")},
                    basis="No incomer observations for this month before the demo clock; no bill is estimated.")
    valid = r[["incomer_kw", "incomer_kvar"]].dropna()
    by_band = {k: 0.0 for k in ("peak", "normal", "night")} | {k: float(v) for k, v in b["kwh_by_band"].items()}
    return dict(common, status=b["status"], days=int(len(pd.Index(valid.index.date).unique())), observed_minutes=observed,
                coverage=b["coverage"]["share"], coverage_detail=b["coverage"], kwh=b["kwh"], kvah=b["kvah"], md_kva=b["md_kva"],
                billable_kva=b["billable_kva"], floor_kva=b["floor_kva"], pf=b["pf"], energy_rs=b["energy_rs"], demand_rs=b["demand_rs"],
                pf_penalty_rs=b["pf_penalty_rs"], pf_penalty_share=t.pf_penalty_share(b["pf"]) if b["pf"] is not None else None,
                total_rs=b["total_rs"], kwh_by_band=by_band, engine_note=b.get("note"),
                basis=("Twin incomer data to the demo clock (tariff.monthly_bill): energy at ToD rates, the full monthly demand charge on "
                       "max(MD from complete 15-minute blocks, floor), tiered PF rule; electricity tax and other charges are not included."),
                provenance="simulated")


# ---------------------------------------------------------------- evidence

def assumptions(cfg=DEFAULT):
    result = []

    def unit(name):
        return next((u for suffix, u in [("_kw", "kW"), ("_kva", "kVA"), ("_rs", "\u20b9"), ("_min", "min"), ("_h", "h"), ("_pct", "fraction"), ("_t", "t"), ("_kwh_per_t", "kWh/t"), ("_rs_per_unit", "\u20b9/unit"), ("_rs_per_kvah", "\u20b9/kVAh")] if name.endswith(suffix)), None)
    sources = {"plant": "Annual-model assumption", "baseline": "Annual-model assumption", "urjalens": "Annual-model assumption", "conservative": "Annual-model assumption",
               "tariff": cfg.tariff.source, "carbon": cfg.carbon.grid_ef_source}
    for field in fields(cfg):
        block = getattr(cfg, field.name)
        for f in fields(block):
            result.append(dict(group=type(block).__name__, name=f.name, value=jsonsafe(getattr(block, f.name)), unit=unit(f.name), provenance="assumption", source=sources.get(field.name, "UrjaLens assumption")))
    for module in (twin, heat_engine, detectives, carbon, renewables):
        for name, value in vars(module).items():
            if name.isupper() and (isinstance(value, (int, float)) or isinstance(value, tuple) and all(isinstance(v, (int, float)) for v in value)):
                result.append(dict(group=module.__name__.split(".")[-1], name=name, value=jsonsafe(value), unit=unit(name.lower()), provenance="assumption", source="UrjaLens assumption"))
    return result


def validation(s, now):
    h = visible_heats(s, now)
    truth = s.dataset.truth_heats.loc[s.dataset.truth_heats.end <= now]
    events = s.dataset.events.loc[s.dataset.events.end <= now]
    fs = [f for f in s.full_findings if all(pd.Timestamp(e.end) <= now for e in f.evidence)]
    scores = detectives.score_detectives(fs, events)
    # docs/test_report.json is written by scripts/test_report.py from a real run and
    # shipped in the image; data/test_report.json is a local override.
    # The newer file wins, so a stale local override cannot mask a fresh recorded run.
    tests = None
    candidates = [p for p in (ROOT / "data" / "test_report.json", ROOT / "docs" / "test_report.json") if p.exists()]
    for test_path in sorted(candidates, key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            tests = json.loads(test_path.read_text(encoding="utf-8")) if test_path.exists() and test_path.stat().st_size else None
        except (ValueError, OSError):
            tests = None
        if tests:
            break
    return dict(real_data=s.uci, heat_detection={**detection_scores(h, truth), "provenance": "simulated"},
        detectives=dict(by_type={k: v for k, v in scores.items() if k != "overall"}, overall=scores["overall"]["rate"], overall_counts=scores["overall"], provenance="simulated"),
        scheduler={**s.scheduler_validation, "provenance": "modelled"},
        twin_phase_statistics=mv_response(s, now)["phase_statistics"], demo_heat=lead_heat(s, now),
        sensitivity=schedule_sensitivity(s, compute=False),
        round1_reproduced=bool(round(s.round1["summary"]["bill_saved_rs"] / 1e5, 1) == 83.1 and round(s.round1["conservative"]["bill_saved_rs"] / 1e5, 1) == 62.9), tests=tests, assumptions=assumptions(s.cfg))


def messages_phone(session, phone):
    """Store key for one session's simulator/webhook phone transcript."""
    return session_key(session, phone)
