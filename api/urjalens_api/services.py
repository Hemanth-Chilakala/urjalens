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
from urjalens.tariff import band_mask, monthly_bill, tod_band, tod_multiplier
from .demo import TZ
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
        today = aggregate.daily_summary(readings(s, now, now.normalize()), visible_heats(s, now), s.dataset.phases, s.cfg)
        return pd.concat([full, today], ignore_index=True)
    return s.cached(("daily", now), build)


def band_label(name, multiplier):
    return "Normal" if name == "normal" and multiplier == 1 else f"{name.capitalize()} \u00d7{multiplier:.2f}"


def tariff_block(cfg):
    t, cd = cfg.tariff, cfg.plant.contract_demand_kva
    return dict(name=t.name, billing_unit=t.billing_unit, energy_rs_per_unit=t.energy_rs_per_unit,
                energy_rs_per_kvah=t.energy_rs_per_unit, demand_rs_per_kva_month=t.demand_rs_per_kva_month,
                demand_floor_share=t.demand_floor_share, demand_floor_kva=t.floor_kva(cd),
                pf_penalty_below=t.pf_penalty_below, md_interval_min=t.md_interval_min, source=t.source, note=t.note,
                bands=[dict(band=b, start_hour=a, end_hour=z, multiplier=m, label=band_label(b, m), provenance="assumption")
                       for b, a, z, m in t.bands], provenance="assumption")


def plant(s):
    p = s.cfg.plant
    return dict(name=p.name, city=p.city, state=p.state, description=p.description, timezone=p.timezone,
        channels=[dict(id=c, label=CHANNEL_LABELS.get(c, c.replace("_", " ").title()), rated_kw=p.furnace_power_kw if c == "furnace" else None, provenance="assumption") for c in ALL_COLUMNS],
        tariff=tariff_block(s.cfg),
        contract_demand_kva=p.contract_demand_kva, shift=dict(start_hour=p.shift_start_hour, end_hour=p.shift_end_hour, provenance="assumption"),
        languages=p.languages, furnace=dict(power_kw=p.furnace_power_kw, power_supplies=p.furnace_power_supplies, tonnes_per_heat=p.tonnes_per_heat, provenance="assumption"),
        casting_yield=p.casting_yield, provenance="assumption")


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
                    done_rs_per_month=done_t["opportunity_rs_per_month"], open_root_causes=open_t["root_causes"],
                    count_by_severity={v: sum(c["severity"] == v for c in cards) for v in ("critical", "warning", "info")},
                    basis="One card per root cause; each card's Rs/month is its largest occurrence estimate. Open totals add distinct opportunity root causes; risks (e.g. a demand spike) are reported separately and never added.",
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


def _plan_id(day, inputs, starts):
    payload = json.dumps(dict(day=str(day), inputs=jsonsafe(inputs), starts=list(starts)), sort_keys=True)
    return sha256(payload.encode()).hexdigest()[:16]


def _store_plan(s, plan):
    key = f"plan:{plan['plan_id']}"
    if s.store.get_meta(key) is None:
        s.store.set_meta(key, jsonsafe(plan))


def get_plan(s, plan_id):
    if not isinstance(plan_id, str) or not plan_id.isalnum() or len(plan_id) > 64:
        return None
    return s.store.get_meta(f"plan:{plan_id}")


def schedule(s, now, overrides=None, day=None):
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
        inp = scheduler.inputs_from_config(cfg, day, base_load_kw=base, pv_kw=pv, **overrides)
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
        inputs = dict(n_heats=inp.n_heats, heat_minutes=duration, slot_minutes=inp.slot_minutes, buffer_max=inp.buffer_max,
                      mould_stock0=inp.mould_stock0, mould_rate_per_hour=inp.mould_rate_per_slot * 60 / inp.slot_minutes,
                      contract_demand_kva=inp.contract_demand_kva, solar_kwp=kwp, power_supplies=inp.power_supplies,
                      tariff=cfg.tariff.name, multipliers={b: m for b, _, _, m in cfg.tariff.bands}, provenance="assumption")
        cycle = inp.cycle or {}
        heat_cycle = dict(minutes=duration, slots=inp.heat_slots, melt_kw=cycle.get("melt_kw"), hold_kw=cycle.get("hold_kw"),
                          profile_kw=[float(v) for v in profile_kw], quantile=cycle.get("quantile"),
                          quantile_minutes=cycle.get("quantile_minutes"), kwh_per_heat=float(profile_kw.sum() * slot / 60),
                          basis=cycle.get("basis", "Flat profile"), provenance="modelled")
        reference = dict(method=scheduler.REFERENCE_METHOD, feasible=feasible, status=result.reference_status,
                         violations=result.reference_violations, configured_starts=result.configured_starts,
                         configured_violations=result.configured_violations, provenance="modelled")
        plan_id = _plan_id(day, {k: v for k, v in inputs.items() if k != "provenance"}, result.starts)
        response = dict(plan_id=plan_id, day=str(day), day_label=day_label(day), next_production_day=f"Next production day \u00b7 {day_label(day)}",
                        rolled_from=rolled_from, custom=custom, inputs=inputs, heat_cycle=heat_cycle, reference=reference,
                        result=result.to_dict(), baseline_slots=slots(result.baseline_starts),
                        optimised_slots=slots(result.starts, result.power_supply), load=points(load), bands=bands(day, cfg),
                        annual_saving_rs=saving * cfg.plant.production_days_per_year if saving is not None else None,
                        solar_unaware_cost_rs=unaware_cost, provenance="modelled")
        if result.status in ("optimal", "time_limit"):
            _store_plan(s, plan_summary(response))
        return response
    return s.cached(key, build)


def plan_summary(plan):
    r, inputs = plan["result"], plan["inputs"]
    saving = r["saving_rs"] if plan["reference"]["feasible"] and r["saving_rs"] is not None and np.isfinite(r["saving_rs"]) else None
    return dict(plan_id=plan["plan_id"], day=plan["day"], day_label=plan["day_label"], rolled_from=plan["rolled_from"],
                starts=r["starts"], baseline_starts=r["baseline_starts"], saving_rs_day=saving,
                heats_moved_out_of_peak=r["heats_moved_out_of_peak"], status=r["status"], n_heats=inputs["n_heats"],
                heat_minutes=inputs["heat_minutes"], custom=plan["custom"], reference_feasible=plan["reference"]["feasible"],
                mould_ready=dict(initial_heats=inputs["mould_stock0"], per_hour=inputs["mould_rate_per_hour"]),
                provenance="modelled")


# ---------------------------------------------------------------- M&V

TARIFF_MEASURES = {
    "ToD": "Bill ToD split: peak-band share of kWh, before vs after (peak energy share tile).",
    "Power-factor": "Monthly bill: average PF against the tariff's 0.90 penalty threshold.",
}


def _rate_series(report):
    return (report.cost_rs / report.kwh).set_axis(report.date.astype(str))


def mv_response(s, now):
    def build():
        daily = daily_visible(s, now)
        # Regression and uncertainty require complete calendar days; partial day is
        # excluded from verification instead of pretending it is a full daily point.
        complete = daily.loc[daily.date < now.date()].reset_index(drop=True)
        usable_mask, excluded = mv.coverage_gate(complete)
        usable = complete.loc[usable_mask] if len(complete) else complete
        baseline = usable.loc[usable.phase == "baseline"]
        report = usable.loc[usable.phase == "reporting"]
        model, reason = None, None
        if len(baseline) >= mv.MIN_BASELINE_DAYS and baseline.production_day.nunique() > 1:
            try:
                model = mv.fit_baseline(baseline)
            except ValueError as exc:
                reason = f"Baseline fit failed: {exc}"
        else:
            reason = f"Fewer than {mv.MIN_BASELINE_DAYS} usable baseline days with both production and idle days"
        if model is not None and len(report) < mv.MIN_REPORTING_DAYS:
            reason = "No complete reporting-period day with enough data yet"
        status = "ok" if model is not None and len(report) >= mv.MIN_REPORTING_DAYS else "insufficient_data"
        verified = mv.verify_savings(model, report, report.cost_rs / report.kwh) if status == "ok" else {}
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
        # Sub-meter engineering estimates on aligned complete-day windows: all
        # complete baseline days against all complete reporting days.
        measures = []
        cfg = s.cfg
        base_days = set(complete.loc[complete.phase == "baseline", "date"])
        rep_days = set(complete.loc[complete.phase == "reporting", "date"])
        r = readings(s, now.normalize())
        before = r.loc[np.isin(r.index.date, list(base_days))]
        after = r.loc[np.isin(r.index.date, list(rep_days))]
        unit = cfg.tariff.unit_factor(cfg.urjalens.power_factor)
        for channel in ("furnace", "compressor", "cooling", "lighting"):
            kwh = float((before[channel].mean() - after[channel].mean()) * 24 * 30) if len(before) and len(after) else None
            measures.append(dict(measure=channel, kwh_month=kwh, rs_month=kwh * cfg.tariff.energy_rs_per_unit * unit if kwh is not None else None,
                                 method="Sub-meter engineering estimate", days_before=len(base_days), days_after=len(rep_days),
                                 note="Mean channel kW on complete baseline days vs complete reporting days x 24 h x 30; not production-normalised and not additive to the whole-facility estimate.", provenance="simulated"))
        # Rolling 30 complete days, so the figure does not collapse on the 1st of a month.
        window_from = str((now.normalize() - pd.Timedelta(days=30)).date())
        window = [x for x in verified.get("series", []) if x["date"] >= window_from]
        rate = _rate_series(report) if len(report) else pd.Series(dtype=float)
        saving_month = sum((x["baseline"] - x["actual"]) * float(rate[x["date"]]) for x in window) if status == "ok" and window else None
        if status == "ok" and not window:
            saving_month = None
        avoided_window = sum(x["baseline"] - x["actual"] for x in window) if window else None
        share = cfg.commercials.zero_capex_share_of_savings
        real = s.uci["mv"]
        fu = verified.get("fractional_uncertainty_90")
        return dict(status=status, insufficient_reason=None if status == "ok" else reason, excluded_days=excluded,
            model=asdict(model) if model else None, fit_label=model.ashrae["label"] if model else None,
            baseline_period=period(baseline), reporting_period=period(report),
            verified={k: verified.get(k) for k in ("avoided_kwh", "avoided_pct", "avoided_rs", "fractional_uncertainty_90", "absolute_uncertainty_kwh_90", "meets_50pct_rule")},
            labels=dict(result="Estimated on twin", fit=mv.FIT_LABEL, rs_tile="Estimated value of avoided electricity",
                        kwh_band=(f"\u00b1{verified['absolute_uncertainty_kwh_90']:,.0f} kWh (90%, regression only)" if status == "ok" else None),
                        method="Whole-facility regression on twin data (IPMVP Option C-style); sub-meters are engineering estimates"),
            series=series, scatter=jsonsafe(complete[["date", "liquid_t", "kwh", "phase"]]), by_measure=measures,
            zero_capex=_zero_capex(cfg, saving_month), real_data={k: real[k] for k in ("r2", "cv_rmse", "nmbe", "ashrae")} | dict(dataset="UCI Steel Industry Energy Consumption (Korea, 2018)", provenance="measured"),
            verified_saving_rs_month=saving_month, verification_cutoff=str(now.normalize().date()),
            verified_window=dict(start=window[0]["date"] if window else None, end=window[-1]["date"] if window else None, days=len(window),
                                 avoided_kwh=avoided_window, kwh_30d_equivalent=avoided_window * 30 / len(window) if window else None,
                                 uncertainty_pct_90=fu, provenance="simulated"),
            reconciliation=_reconciliation(s, window, saving_month),
            note="Daily M&V excludes the current partial day and days below 95% meter coverage. Cumulative bands apply to reporting days only.", provenance="simulated")
    return s.cached(("mv", now), build)


def _zero_capex(cfg, saving_month):
    c = cfg.commercials
    share = c.zero_capex_share_of_savings
    capex = c.kit_capex_rs + c.retrofit_capex_rs
    if saving_month is None:
        return dict(share=share, invoice_rs_month=None, plant_keeps_rs_month=None, financed_capex_rs=capex,
                    recovery_months=None, cash_36m=None, basis="Insufficient data", provenance="modelled")
    invoice = max(0, saving_month) * share
    months = 36
    return dict(share=share, invoice_rs_month=invoice, plant_keeps_rs_month=saving_month - invoice, financed_capex_rs=capex,
                recovery_months=capex / invoice if invoice > 0 else None,
                cash_36m=dict(months=months, plant_saving_rs=saving_month * months, financier_receipts_rs=invoice * months,
                              financier_net_rs=invoice * months - capex, plant_keeps_rs=(saving_month - invoice) * months,
                              provenance="modelled"),
                basis=("Share of the twin's estimated avoided-electricity value only, at a constant monthly run rate; "
                       "excludes finance cost, service fees and bill-only measures (ToD, PF), which need agreed bill-based terms."),
                provenance="modelled")


def _reconciliation(s, window, saving_rs):
    """Twin estimate next to the TN-scenario annual model, per 30 days.

    Whole-facility M&V counts kWh only, so tariff measures (ToD shift, PF) are
    listed with how they are checked instead of being folded into the kWh comparison.
    """
    if not window or saving_rs is None:
        return None
    days = len(window)
    kwh = sum(x["baseline"] - x["actual"] for x in window) * 30 / days
    tn = s.tn
    measures = tn["measures"]
    tariff = [m for m in measures if any(m["measure"].startswith(k) for k in TARIFF_MEASURES)]
    energy = [m for m in measures if m not in tariff]
    modelled_kwh = tn["summary"]["kwh_saved"] / 12
    tod_tn = next((m["kwh_saved"] for m in tn["measures"] if m["measure"].startswith("ToD")), 0.0)
    tod_r1 = next((m["kwh_saved"] for m in s.round1["measures"] if m["measure"].startswith("ToD")), 0.0)
    return dict(scenario="tn_ht", modelled_kwh_month=modelled_kwh, verified_kwh_month=kwh, verified_share=kwh / modelled_kwh if modelled_kwh else None,
        energy_measures_rs_month_modelled=sum(m["rs_saved"] for m in energy) / 12,
        verified_rs_month=saving_rs * 30 / days, days=days,
        scheduling_cooling_interaction_kwh_yr=dict(round1=tod_r1, tn_ht=tod_tn),
        tariff_measures=[dict(measure=m["measure"], rs_month_modelled=m["rs_saved"] / 12, verified_by=next(v for k, v in TARIFF_MEASURES.items() if m["measure"].startswith(k)), provenance="modelled") for m in tariff],
        note=("The annual model is the TN-tariff scenario at full, sustained adoption. The twin's reporting period keeps realistic slippage "
              "(the compressor is left on about one night in ten, holding time still varies), so the whole-facility estimate is below the model. "
              "ToD shifting and PF correction change the bill rather than the kWh, so they are checked from the tariff bands and the bill, not by this regression. "
              f"Scheduling also changes the cooling run window: in Round 1 the ToD measure carried {tod_r1:,.0f} kWh/yr of cooling energy; "
              f"on the TN plan it carries {tod_tn:,.0f} kWh/yr. That interaction is counted under scheduling, not cooling."),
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


def _period_bounds(s, now, period):
    if period == "last_30d":
        return max(now.normalize() - pd.Timedelta(days=30), s.dataset.readings.index[0]), now
    dates = s.dataset.phases.loc[s.dataset.phases.phase == period, "date"]
    return pd.Timestamp(dates.iloc[0], tz=TZ), min(now, pd.Timestamp(dates.iloc[-1], tz=TZ) + pd.Timedelta(days=1))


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
    if not (selected.tonnes.notna() & (selected.grade == grade)).any():
        return None, selected, lo, hi
    return carbon.passport(selected, readings(s, hi, lo), s.cfg, lo, hi, product_key=key), selected, lo, hi


def passport(s, now, period="last_30d", product="default"):
    key = _product_key(s, product)
    info = s.cfg.carbon.products[key]
    p, h, lo, hi = passport_object(s, now, period, key)
    if p is None:
        # Empty historical periods are represented honestly, including required fields.
        result = {f.name: None for f in fields(carbon.CarbonPassport)}
        result.update(product=f"{info['product']}, CN {info['cn_code']}", cn_code=info["cn_code"], cbam_covered=carbon.is_cbam_covered(info["cn_code"], s.cfg),
                      installation=s.cfg.plant.name, period_start=lo.isoformat(), period_end=hi.isoformat(), good_t=0, data_quality={},
                      notes=["No complete matched heats of this grade in this period."], provenance="simulated", product_key=key, grade=info["grade"],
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


def overview(s, now, session=DEFAULT_SESSION):
    # Actions are overlaid after retrieving the cached numeric payload.
    def build():
        d = daily_visible(s, now)
        h = visible_heats(s, now)
        today_h = h.loc[h.start >= now.normalize()]
        # Comparable windows: complete production days that pass the M&V data gate,
        # ratio of sums on both sides. A partial day swings with the first
        # (cold-crucible) heats, so the tile always uses complete days.
        complete = d.loc[d.date < now.date()].reset_index(drop=True)
        usable_mask, _ = mv.coverage_gate(complete)
        usable = complete.loc[usable_mask] if len(complete) else complete
        baseline = usable.loc[(usable.phase == "baseline") & usable.production_day]
        baseline_sec = _ratio(baseline, "kwh", "good_t")
        recent = usable.loc[usable.production_day].tail(7)
        sec = _ratio(recent, "kwh", "good_t")
        peak_kwh = lambda f: (f.peak_share * f.kwh)
        recent_peak = float(peak_kwh(recent).sum() / recent.kwh.sum()) if len(recent) and recent.kwh.sum() else None
        base_peak = float(peak_kwh(baseline).sum() / baseline.kwh.sum()) if len(baseline) and baseline.kwh.sum() else None
        week = readings(s, now, now - pd.Timedelta(days=7))
        kva = aggregate.apparent_kva(week)
        pf = week.incomer_kw.sum() / kva.sum() if kva.sum() else None
        base_dates = d.loc[d.phase == "baseline", "date"]
        base_r = readings(s, now, pd.Timestamp(base_dates.min(), tz=TZ)) if len(base_dates) else week.iloc[:0]
        base_r = base_r.loc[base_r.index < pd.Timestamp(base_dates.max(), tz=TZ) + pd.Timedelta(days=1)] if len(base_r) else base_r
        base_kva = aggregate.apparent_kva(base_r) if len(base_r) else None
        pf_base = base_r.incomer_kw.sum() / base_kva.sum() if base_kva is not None and base_kva.sum() else None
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
        carbon_now, carbon_base = pp.get("total_t_co2_per_t"), pp_base.get("total_t_co2_per_t")
        savings_context = (f"Estimated value of avoided electricity on {vw['days']} complete reporting days to {vw['end']}; today excluded."
                           if mvdata["status"] == "ok" and vw["days"] else
                           "Insufficient data: no complete reporting-period days with enough meter coverage yet.")
        kpis = [tile("sec", "Energy per tonne good castings", sec, "kWh/t", f"Last 7 full production days (ratio of sums). Baseline-phase production days {baseline_sec:,.0f} kWh/t." if baseline_sec else "Last 7 full production days.", f"{improvement:.1%} better" if improvement is not None else "Insufficient production", improvement >= 0 if improvement is not None else None, 0),
            tile("savings_month", "Estimated savings on twin, last 30 days", savings, "\u20b9 lakh", savings_context, f"\u00b1{fu:.0%} (90%, regression)" if fu is not None and np.isfinite(fu) and vw["days"] else ""),
            tile("peak_share", "Peak-band energy share (kWh)", recent_peak * 100 if recent_peak is not None else None, "%",
                 f"Last 7 full production days, kWh in {s.cfg.tariff.name} peak bands; baseline production days {base_peak:.1%}." if base_peak is not None else "Last 7 full production days.", digits=1),
            tile("carbon", "Carbon intensity", carbon_now, "tCO\u2082/t", f"Last 30 days, {pp.get('grade') or ''} worksheet: CBAM embedded {fmt(pp.get('cbam_embedded_t_co2_per_t'))} + other upstream {fmt(pp.get('other_upstream_t_co2_per_t'))} + electricity {fmt(pp.get('indirect_t_co2_per_t'))}.", f"was {carbon_base:.3f}" if carbon_now is not None and carbon_base is not None else "", bool(carbon_now <= carbon_base) if carbon_now is not None and carbon_base is not None else None, digits=3),
            tile("pf", "Power factor", pf, "", f"Energy-weighted PF, last 7 days. {s.cfg.tariff.name}: no charge until PF < {s.cfg.tariff.pf_penalty_below:.2f}." if s.cfg.tariff.pf_penalty_below else "Energy-weighted PF, last 7 days.", f"was {pf_base:.3f}" if pf is not None and pf_base is not None else "", bool(pf >= pf_base) if pf is not None and pf_base is not None else None, digits=3)]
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
        return dict(now=now.isoformat(), date=str(now.date()), kpis=kpis,
            load=dict(resolution="15min", points=points(actual), plan=plan, bands=bands(now.date(), s.cfg), contract_demand_kw=s.cfg.plant.contract_demand_kva * s.cfg.urjalens.power_factor, provenance="simulated", plan_provenance="modelled",
                      plan_source="Today's MILP plan (planning heat cycle) plus the last 7 days' mean non-furnace load"),
            annotations=_annotations(today_findings, now),
            heats_today=dict(done=len(today_h), planned=sched["inputs"]["n_heats"] if sched["day"] == str(now.date()) else 0, in_peak=sum(_in_peak(row, s.cfg) for row in today_h.itertuples()), provenance="simulated"),
            actions=[], machine_health=health,
            schedule=dict(plan_id=sched["plan_id"], day=sched["day"], day_label=sched["day_label"], is_today=sched["day"] == str(now.date()), baseline=r["baseline_starts"], optimised=r["starts"],
                          reference_feasible=sched["reference"]["feasible"], saving_rs_day=saving_day, heats_moved_out_of_peak=r["heats_moved_out_of_peak"],
                          heat_minutes=sched["inputs"]["heat_minutes"], slot_minutes=sched["inputs"]["slot_minutes"], provenance="modelled"),
            passport=dict(actual_t_co2_per_t=pp.get("total_t_co2_per_t"), cbam_embedded_t_co2_per_t=pp.get("cbam_embedded_t_co2_per_t"), indirect_t_co2_per_t=pp.get("indirect_t_co2_per_t"),
                          other_upstream_t_co2_per_t=pp.get("other_upstream_t_co2_per_t"), product=pp.get("product"), status_label="Simulated \u00b7 unverified", provenance="simulated"))
    result = dict(s.cached(("overview", now), build))
    result["actions"] = ranked(s, now, session=session)
    return result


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
        picked.append(dict(ts=min(starts).isoformat(), label=f["title"], kind=f.get("kind", "waste") if f.get("kind") == "risk" else "waste"))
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

    # Averages leave out heats flagged as possible merges; the table still lists them.
    def clean(frame):
        bench = frame.grade.map(s.cfg.twin.melt_kwh_per_t)
        return frame.loc[~(frame.sec_kwh_per_t > targets.merged_sec_ratio * bench)]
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


def renewables_response(s, now, kwp=None, solar_share=None):
    key = ("renewables", now, kwp, solar_share)

    def build():
        r = readings(s, now)
        lo = max(s.dataset.readings.index[0], now.normalize() - pd.Timedelta(days=29))
        load = r.loc[(r.index >= lo) & (r.index < now.normalize()), "incomer_kw"].resample("15min").mean()
        if len(load) < 7 * 96:
            solar = dict(rows=[], recommended_kwp=None, roof_limit_kwp=s.cfg.solar.roof_area_m2 / s.cfg.solar.m2_per_kwp, assumptions=["At least 7 complete visible days required."], provenance="modelled")
            return dict(solar=solar, selected=None, day_profile=[], schedule_with_solar=dict(saving_rs_day_extra=None, optimised=[], status="unavailable"), open_access=s.open_access, fuel_switch=s.fuel_switch, water=s.water, provenance="modelled")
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
            open_access=s.open_access, fuel_switch=renewables.fuel_switch(s.cfg.plant.production_days_per_year * s.cfg.plant.heats_per_day * s.cfg.plant.tonnes_per_heat, s.cfg, solar_share=share), water=s.water, provenance="modelled")
    return s.cached(key, build)


# ---------------------------------------------------------------- impact

def _ladder(s, now):
    tn, r1, mc = s.tn, s.round1, s.mc
    mvdata = mv_response(s, now)
    month = mvdata["verified_saving_rs_month"]
    fu = mvdata["verified_window"].get("uncertainty_pct_90")
    twin_value = month * 365 / 30 if month is not None else None
    band = twin_value * fu if twin_value is not None and fu is not None and np.isfinite(fu) else None
    return [
        dict(key="round1_modelled", label="Round-1 modelled (illustrative kVAh tariff)", value_rs_yr=r1["summary"]["bill_saved_rs"],
             low_rs_yr=r1["conservative"]["bill_saved_rs"], high_rs_yr=None,
             basis="Round-1 annual model: kVAh billing, solar 09-17 x0.90, peak 18-22 x1.20, Rs 600/kVA on recorded MD, 0.72 t/MWh. Low = conservative scenario.", provenance="modelled"),
        dict(key="tn_modelled", label="TN HT tariff, modelled", value_rs_yr=tn["summary"]["bill_saved_rs"],
             low_rs_yr=tn["conservative"]["bill_saved_rs"], high_rs_yr=None,
             basis=f"Same annual model on {s.cfg.tariff.name}: kWh billing, peaks 06-10 and 18-22 x1.25, night x0.95, demand on max(MD, 1,710 kVA). Low = conservative scenario.", provenance="modelled"),
        dict(key="monte_carlo", label="Monte Carlo P10-P90 (TN)", value_rs_yr=mc["bill_saved_rs"]["p50"], low_rs_yr=mc["bill_saved_rs"]["p10"],
             high_rs_yr=mc["bill_saved_rs"]["p90"], basis=f"{mc.get('label', '')} on the TN annual model; P50 shown with P10 and P90.", provenance="modelled"),
        dict(key="twin_estimated", label="Estimated on twin, annualised", value_rs_yr=twin_value,
             low_rs_yr=twin_value - band if band is not None else None, high_rs_yr=twin_value + band if band is not None else None,
             basis=(f"Whole-facility regression on {mvdata['verified_window']['days']} complete twin reporting days, x 365/30; energy only "
                    "(ToD and PF bill effects excluded); band = regression uncertainty at 90%." if month is not None else "Insufficient data"),
             provenance="simulated"),
    ]


def impact(s, now=None):
    now = now if now is not None else s.now()
    scale = annual.scale_up(s.tn)

    def renamed(v):
        return dict(gwh_yr=v["gwh_saved"], t_co2_yr=v["t_co2_saved"], rs_crore_yr=v["rs_crore_saved"], kwh_saved_pct=v["kwh_saved_pct"], bill_saved_pct=v["bill_saved_pct"], provenance="modelled")
    scenarios = [annual.scenario_row("tn_ht", "TN HT-I A tariff (primary)", s.tn, s.cfg),
                 annual.scenario_row("round1", "Round-1 illustrative tariff (legacy)", s.round1, round1_config(s.cfg))]
    return dict(scenarios=scenarios, round1=s.round1, tn=s.tn, measures=s.tn["measures"],
                scenarios_measures=dict(tn_ht=s.tn["measures"], round1=s.round1["measures"]),
                monte_carlo=s.mc, tornado=s.tornado, ladder=_ladder(s, now),
                scale=dict(plants=scale["plants"], avg_plant_gwh=scale["avg_plant_gwh"], **renamed(scale["base"]), method=scale["method"],
                           conservative=renamed(scale["conservative"])),
                provenance="modelled")


# ---------------------------------------------------------------- bill

def bill(s, now, month=None):
    """Month-to-date (or a past month's) bill from visible incomer data."""
    if month is None:
        start = now.normalize().replace(day=1)
    else:
        start = pd.Timestamp(f"{month}-01", tz=TZ)
    end = min(now, start + pd.offsets.MonthBegin(1))
    r = readings(s, end, start)
    b = monthly_bill(r, s.cfg.tariff, s.cfg.plant.contract_demand_kva)
    days = int(len(pd.Index(r.index.date).unique())) if len(r) else 0
    return dict(month=start.strftime("%Y-%m"), days=days, kwh=b["kwh"], kvah=b["kvah"], md_kva=b["md_kva"], billable_kva=b["billable_kva"],
                floor_kva=b["floor_kva"], pf=b["pf"], energy_rs=b["energy_rs"], demand_rs=b["demand_rs"], pf_penalty_rs=b["pf_penalty_rs"],
                total_rs=b["total_rs"], tariff_name=s.cfg.tariff.name, billing_unit=s.cfg.tariff.billing_unit,
                basis="Twin incomer data to the demo clock; energy at ToD rates, the full monthly demand charge on max(MD, floor), PF rule; taxes and other charges excluded.",
                provenance="simulated")


# ---------------------------------------------------------------- evidence

def assumptions(cfg=DEFAULT):
    result = []

    def unit(name):
        return next((u for suffix, u in [("_kw", "kW"), ("_kva", "kVA"), ("_rs", "\u20b9"), ("_min", "min"), ("_h", "h"), ("_pct", "fraction"), ("_t", "t"), ("_kwh_per_t", "kWh/t"), ("_rs_per_unit", "\u20b9/unit"), ("_rs_per_kvah", "\u20b9/kVAh")] if name.endswith(suffix)), None)
    sources = {"plant": "Round-1 model", "baseline": "Round-1 model", "urjalens": "Round-1 model", "conservative": "Round-1 model",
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
    tests = None
    for test_path in (ROOT / "data" / "test_report.json", ROOT / "docs" / "test_report.json"):
        try:
            tests = json.loads(test_path.read_text(encoding="utf-8")) if test_path.exists() and test_path.stat().st_size else None
        except (ValueError, OSError):
            tests = None
        if tests:
            break
    return dict(real_data=s.uci, heat_detection={**detection_scores(h, truth), "provenance": "simulated"},
        detectives=dict(by_type={k: v for k, v in scores.items() if k != "overall"}, overall=scores["overall"]["rate"], overall_counts=scores["overall"], provenance="simulated"),
        scheduler={**s.scheduler_validation, "provenance": "modelled"}, round1_reproduced=bool(round(s.round1["summary"]["bill_saved_rs"] / 1e5, 1) == 83.1 and round(s.round1["conservative"]["bill_saved_rs"] / 1e5, 1) == 62.9), tests=tests, assumptions=assumptions(s.cfg))


def messages_phone(session, phone):
    """Store key for one session's simulator/webhook phone transcript."""
    return session_key(session, phone)
