"""Engine-to-contract adapters. No HTTP or global mutable application state."""
from dataclasses import asdict, fields, is_dataclass, replace
from datetime import timedelta
import json
import math
import numpy as np
import pandas as pd
from urjalens import aggregate, annual, carbon, detectives, heats as heat_engine, mv, renewables, scheduler, twin
from urjalens.config import ALL_COLUMNS, CHANNELS, CHANNEL_LABELS, DEFAULT
from urjalens.tariff import tod_band, tod_multiplier
from .demo import TZ
from .jsonsafe import jsonsafe, numeric_blocks
from .settings import ROOT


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


def plant(s):
    p, t = s.cfg.plant, s.cfg.tariff
    edges = sorted({0, 24, *t.solar_window, *t.peak_window})
    return dict(name=p.name, city=p.city, state=p.state, description=p.description, timezone=p.timezone,
        channels=[dict(id=c, label=CHANNEL_LABELS.get(c, c.replace("_", " ").title()), rated_kw=p.furnace_power_kw if c == "furnace" else None, provenance="assumption") for c in ALL_COLUMNS],
        tariff=dict(energy_rs_per_kvah=t.energy_rs_per_kvah, demand_rs_per_kva_month=t.demand_rs_per_kva_month,
                    bands=[dict(band=b, start_hour=a, end_hour=z, multiplier=m, provenance="assumption") for b, a, z, m in
                           [(tod_band(a, t), a, z, tod_multiplier(a, t)) for a, z in zip(edges, edges[1:])]], provenance="assumption"),
        contract_demand_kva=p.contract_demand_kva, shift=dict(start_hour=p.shift_start_hour, end_hour=p.shift_end_hour, provenance="assumption"),
        languages=p.languages, furnace=dict(power_kw=p.furnace_power_kw, power_supplies=p.furnace_power_supplies, tonnes_per_heat=p.tonnes_per_heat, provenance="assumption"),
        casting_yield=p.casting_yield, provenance="assumption")


def bands(day, cfg):
    origin = pd.Timestamp(day, tz=TZ)
    boundaries = sorted({0, 24, *cfg.tariff.solar_window, *cfg.tariff.peak_window})
    return [dict(start=(origin + pd.Timedelta(hours=a)).isoformat(), end=(origin + pd.Timedelta(hours=b)).isoformat(),
                 band=tod_band(a, cfg.tariff), multiplier=tod_multiplier(a, cfg.tariff), provenance="assumption") for a, b in zip(boundaries, boundaries[1:])]


def findings(s, now, window="24h"):
    start = now.normalize() if window == "today" else now - pd.Timedelta(days={"24h": 1, "7d": 7, "30d": 30}[window])
    start = max(start, s.dataset.readings.index[0])
    if start >= now:
        return []
    raw = s.cached(("findings", now, window), lambda: detectives.run_detectives(readings(s, now), visible_heats(s, now), s.cfg, start, now))
    states = s.store.action_states()
    result = []
    for f in raw:
        d = f.to_dict()
        state = states.get(f.id, {})
        d.update(status=state.get("status", "open"), assignee=state.get("assignee"))
        result.append(d)
    return sorted(result, key=lambda f: f["rs_per_month"] * f["confidence"], reverse=True)


def ranked(s, now, k=3):
    result, roots = [], set()
    for f in findings(s, now):
        if f["status"] in ("open", "assigned") and f["root_cause"] not in roots:
            result.append(f)
            roots.add(f["root_cause"])
        if len(result) >= k:
            break
    return result


def actions(s, now, status="open,assigned", window="today"):
    all_f = findings(s, now, window)
    return dict(actions=[f for f in all_f if f["status"] in status.split(",")],
        totals=dict(open_rs_per_month=sum(f["rs_per_month"] for f in all_f if f["status"] in ("open", "assigned")),
                    done_rs_per_month=sum(f["rs_per_month"] for f in all_f if f["status"] == "done"),
                    count_by_severity={v: sum(f["severity"] == v for f in all_f) for v in ("critical", "warning", "info")}, provenance="simulated"), provenance="simulated")


def set_action(s, now, action_id, status, assignee=None, note=None):
    # Search bounded windows as the action may have come from the historical inbox.
    found = next((f for f in findings(s, now, "30d") if f["id"] == action_id), None)
    if found is None:
        return None
    s.store.upsert_action(action_id, status, assignee, note)
    state = s.store.action_states()[action_id]
    return {**found, "status": state["status"], "assignee": state["assignee"]}


def production_day_on_or_after(day):
    # The demo plant does not melt on Sundays (config.py, twin.py).
    while day.weekday() == 6:
        day += timedelta(days=1)
    return day


def schedule(s, now, overrides=None, day=None):
    overrides = dict(overrides or {})
    requested = day or now.date() + timedelta(days=1)
    day = production_day_on_or_after(requested)
    rolled_from = str(requested) if day != requested else None
    key = ("schedule", now, str(day), rolled_from, json.dumps(overrides, sort_keys=True))
    def build():
        cfg = s.cfg
        tariff_overrides = {k: overrides[k] for k in ("peak_multiplier", "solar_multiplier") if k in overrides}
        if tariff_overrides:
            cfg = cfg.with_tariff(**tariff_overrides)
        kwp = overrides.pop("solar_kwp", 0)
        for k in tariff_overrides:
            overrides.pop(k)
        # Past reporting production days only; time-of-day average of non-furnace load.
        r = readings(s, now)
        report_dates = set(s.daily.loc[(s.daily.phase == "reporting") & s.daily.production_day & (s.daily.date < now.date()), "date"].tail(14))
        hist = r.loc[np.isin(r.index.date, list(report_dates))]
        if hist.empty:
            hist = r.loc[r.index >= now.normalize() - pd.Timedelta(days=7)]
        profile = (hist.incomer_kw - hist.furnace).clip(lower=0).groupby(hist.index.hour * 60 + hist.index.minute).mean()
        index = pd.date_range(pd.Timestamp(day, tz=TZ) + pd.Timedelta(hours=cfg.plant.shift_start_hour),
            pd.Timestamp(day, tz=TZ) + pd.Timedelta(hours=cfg.plant.shift_end_hour), freq="15min", inclusive="left")
        # Mean all 15 minutes in a slot, rather than sampling its first minute.
        base = np.array([profile.reindex(np.arange(t.hour * 60 + t.minute, t.hour * 60 + t.minute + 15)).mean() for t in index])
        base = np.nan_to_num(base)
        pv = renewables.pv_profile(index, kwp, cfg).to_numpy()
        inp = scheduler.inputs_from_config(cfg, day, base_load_kw=base, pv_kw=pv, **overrides)
        result = scheduler.optimise(inp)
        # With PV, also price the plan the optimiser would pick without knowing about
        # PV under the same PV profile: the difference is the scheduling synergy alone.
        unaware_cost = None
        if kwp:
            plain = scheduler.optimise(replace(inp, pv_kw=None))
            if plain.starts and plain.status in ("optimal", "time_limit"):
                unaware_cost = scheduler.cost_of_starts(inp, plain.starts, plain.power_supply)
        duration = inp.heat_slots * inp.slot_minutes
        def slots(starts, ps=None):
            return [dict(start=st, end=(pd.Timestamp(st) + pd.Timedelta(minutes=duration)).isoformat(), band=tod_band(pd.Timestamp(st).hour + pd.Timestamp(st).minute / 60, cfg.tariff), **({"ps": ps[i]} if ps is not None else {})) for i, st in enumerate(starts)]
        def furnace(starts):
            out = np.zeros(len(index))
            for st in starts:
                pos = int((pd.Timestamp(st) - index[0]).total_seconds() / 900)
                out[pos:pos + inp.heat_slots] += inp.furnace_kw
            return out
        load = pd.DataFrame(dict(base_kw=base, furnace_baseline_kw=furnace(result.baseline_starts), furnace_optimised_kw=furnace(result.starts), pv_kw=pv), index=index)
        return dict(day=str(day), rolled_from=rolled_from, inputs=dict(n_heats=inp.n_heats, heat_minutes=duration, slot_minutes=inp.slot_minutes, buffer_max=inp.buffer_max, mould_stock0=inp.mould_stock0, contract_demand_kva=inp.contract_demand_kva, solar_kwp=kwp, power_supplies=inp.power_supplies, provenance="assumption"),
                    result=result.to_dict(), baseline_slots=slots(result.baseline_starts), optimised_slots=slots(result.starts, result.power_supply), load=points(load), bands=bands(day, cfg), annual_saving_rs=result.saving_rs * cfg.plant.production_days_per_year,
                    solar_unaware_cost_rs=unaware_cost, provenance="modelled")
    return s.cached(key, build)


def mv_response(s, now):
    def build():
        daily = daily_visible(s, now)
        # Regression and uncertainty require complete calendar days; partial day is
        # excluded from verification instead of pretending it is a full daily point.
        complete = daily.loc[daily.date < now.date()]
        baseline = complete.loc[complete.phase == "baseline"]
        model = mv.fit_baseline(baseline) if len(baseline) > 5 and baseline.production_day.nunique() > 1 else None
        report = complete.loc[complete.phase == "reporting"]
        verified = mv.verify_savings(model, report, report.cost_rs / report.kwh) if model is not None and len(report) else {}
        series, cumulative = [], 0.0
        lookup = {x["date"]: x for x in verified.get("series", [])}
        if model is not None:
            predicted = mv.predict(model, complete)
            for i, row in complete.iterrows():
                record = lookup.get(str(row.date))
                if record is None:
                    saving = float(predicted.loc[i] - row.kwh)
                    record = dict(date=str(row.date), baseline=float(predicted.loc[i]), actual=row.kwh, saving=saving, cum_saving=None, cum_lo=None, cum_hi=None)
                series.append({**record, "phase": row.phase, "provenance": "simulated"})
        def period(frame):
            return dict(start=str(frame.date.min()) if len(frame) else None, end=str(frame.date.max()) if len(frame) else None)
        # Sub-meter engineering estimates from visible before/after per-day means.
        before = s.dataset.readings.loc[s.dataset.readings.index < min(now, pd.Timestamp(s.dataset.phases.loc[s.dataset.phases.phase != "baseline", "date"].iloc[0], tz=TZ))]
        after_start = pd.Timestamp(s.dataset.phases.loc[s.dataset.phases.phase == "reporting", "date"].iloc[0], tz=TZ)
        after = readings(s, now, after_start)
        measures = []
        for channel in ("furnace", "compressor", "cooling", "lighting"):
            kwh = float((before[channel].mean() - after[channel].mean()) * 24 * 30) if len(before) and len(after) else None
            measures.append(dict(measure=channel, kwh_month=kwh, rs_month=kwh * s.cfg.tariff.energy_rs_per_kvah / s.cfg.urjalens.power_factor if kwh is not None else None, method="Option B sub-meter", note="Before/after daily mean engineering estimate; not production-normalised or additive to Option C.", provenance="simulated"))
        # Rolling 30 complete days, so the figure does not collapse on the 1st of a month.
        rate = (report.cost_rs / report.kwh).set_axis(report.date.astype(str))
        window_from = str((now.normalize() - pd.Timedelta(days=30)).date())
        window = [x for x in verified.get("series", []) if x["date"] >= window_from]
        saving_month = sum((x["baseline"] - x["actual"]) * float(rate[x["date"]]) for x in window)
        share = s.cfg.commercials.zero_capex_share_of_savings
        real = s.uci["mv"]
        reconciliation = _reconciliation(s, window, saving_month)
        return dict(model=asdict(model) if model else None, baseline_period=period(baseline), reporting_period=period(report),
            verified={k: verified.get(k) for k in ("avoided_kwh", "avoided_pct", "avoided_rs", "fractional_uncertainty_90", "absolute_uncertainty_kwh_90", "meets_50pct_rule")},
            series=series, scatter=jsonsafe(complete[["date", "liquid_t", "kwh", "phase"]]), by_measure=measures,
            zero_capex=dict(share=share, invoice_rs_month=max(0, saving_month) * share, plant_keeps_rs_month=saving_month - max(0, saving_month) * share, provenance="modelled"),
            real_data={k: real[k] for k in ("r2", "cv_rmse", "nmbe", "ashrae")} | dict(dataset="UCI Steel Industry Energy Consumption (Korea, 2018)", provenance="measured"),
            verified_saving_rs_month=saving_month, verification_cutoff=str(now.normalize().date()),
            verified_window=dict(start=window[0]["date"] if window else None, end=window[-1]["date"] if window else None, days=len(window), provenance="simulated"),
            reconciliation=reconciliation,
            note="Daily M&V excludes the current partial day. Cumulative bands apply to reporting days only.", provenance="simulated")
    return s.cached(("mv", now), build)


TARIFF_MEASURES = {
    "ToD": "Bill ToD split: peak-band share of kVAh, before vs after (Peak energy share tile).",
    "Power-factor": "Monthly bill: kVAh billed vs kWh metered (billing PF tile).",
}


def _reconciliation(s, window, saving_rs):
    """Verified twin savings next to the Round-1 annual model, per 30 days.

    Option C counts kWh only, so tariff measures (ToD shift, PF) are listed with
    how they are verified instead of being folded into the kWh comparison.
    """
    if not window:
        return None
    days = len(window)
    kwh = sum(x["baseline"] - x["actual"] for x in window) * 30 / days
    measures = s.round1["measures"]
    tariff = [m for m in measures if any(m["measure"].startswith(k) for k in TARIFF_MEASURES)]
    energy = [m for m in measures if m not in tariff]
    modelled_kwh = s.round1["summary"]["kwh_saved"] / 12
    return dict(modelled_kwh_month=modelled_kwh, verified_kwh_month=kwh, verified_share=kwh / modelled_kwh if modelled_kwh else None,
        energy_measures_rs_month_modelled=sum(m["rs_saved"] for m in energy) / 12,
        verified_rs_month=saving_rs * 30 / days, days=days,
        tariff_measures=[dict(measure=m["measure"], rs_month_modelled=m["rs_saved"] / 12, verified_by=next(v for k, v in TARIFF_MEASURES.items() if m["measure"].startswith(k)), provenance="modelled") for m in tariff],
        note=("The annual model is the Round-1 base case at full, sustained adoption. The twin's reporting period keeps realistic slippage "
              "(the compressor is left on about one night in ten, holding time still varies), so whole-facility M&V verifies less kWh than the model. "
              "ToD shifting and PF correction cut the bill rather than the kWh, so they are verified from the tariff bands and the kVAh bill, not by this regression."),
        provenance="modelled")


def passport_object(s, now, period="last_30d", product="default"):
    h = visible_heats(s, now)
    if period == "last_30d":
        lo, hi = max(now.normalize() - pd.Timedelta(days=30), s.dataset.readings.index[0]), now
    else:
        dates = s.dataset.phases.loc[s.dataset.phases.phase == period, "date"]
        lo, hi = pd.Timestamp(dates.iloc[0], tz=TZ), min(now, pd.Timestamp(dates.iloc[-1], tz=TZ) + pd.Timedelta(days=1))
    if hi <= lo:
        return None, h.iloc[:0], lo, hi
    crossing = s.heats.loc[(s.heats.start < hi) & (s.heats.end > hi)]
    if len(crossing):
        hi = crossing.start.min()
    selected = h.loc[(h.start >= lo) & (h.end <= hi)]
    if not selected.tonnes.notna().any():
        return None, selected, lo, hi
    cfg = s.cfg if product == "default" else replace(s.cfg, carbon=replace(s.cfg.carbon, cbam_product=product))
    return carbon.passport(selected, readings(s, hi, lo), cfg, lo, hi), selected, lo, hi


def passport(s, now, period="last_30d", product="default"):
    p, h, lo, hi = passport_object(s, now, period, product)
    if p is None:
        # Empty historical periods are represented honestly, including required fields.
        result = {f.name: None for f in fields(carbon.CarbonPassport)}
        result.update(product=s.cfg.carbon.cbam_product, cn_code=s.cfg.carbon.cbam_cn_code, cbam_covered=carbon.is_cbam_covered(s.cfg.carbon.cbam_cn_code), installation=s.cfg.plant.name, period_start=lo.isoformat(), period_end=hi.isoformat(), good_t=0, data_quality={}, notes=["No complete matched heats in this period."], provenance="simulated")
        emissions = pd.DataFrame()
    else:
        result = p.to_dict()
        emissions = carbon.heat_emissions(h, readings(s, hi, lo), s.cfg)
    monthly = []
    if len(emissions):
        emissions["month"] = emissions.start.dt.strftime("%Y-%m")
        for month, group in emissions.groupby("month"):
            monthly.append(dict(month=month, t_co2_per_t_good=group.total_t.sum() / group.good_t.sum(), kwh_per_t=(group.kwh_furnace + group.kwh_aux_alloc).sum() / group.good_t.sum(), provenance="simulated"))
    result.update(heats=jsonsafe(emissions[["heat_id", "grade", "t_co2_per_t_good"]]) if len(emissions) else [], monthly=monthly, trend=carbon_trend(s, now),
        cbam=dict(covered=result["cbam_covered"], cn_code=result["cn_code"], note="Direct + precursor only; electricity reported separately. Illustrative unverified passport."),
        buyer_scope3_t_co2_per_t=result.get("total_t_co2_per_t"))
    return result


def carbon_trend(s, now):
    """Weekly product intensity over all visible data, Monday-aligned.

    Weeks never split a heat (melting stops before midnight). Partial weeks with
    fewer than 3 production days are dropped: a weekend's idle energy spread over
    a handful of heats would show a spike that is an allocation artefact.
    """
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
                good = e.good_t.sum()
                if good > 0:
                    days = [d for d in pd.date_range(lo, hi - pd.Timedelta(minutes=1), freq="D").date if d in phases.index]
                    phase = pd.Series([phases[d] for d in days]).mode().iloc[0] if days else None
                    out.append(dict(week_start=str(lo.date()), phase=phase, t_co2_per_t_good=e.total_t.sum() / good,
                        cbam_embedded_t_co2_per_t=e.cbam_embedded_t.sum() / good, kwh_per_t=(e.kwh_furnace + e.kwh_aux_alloc).sum() / good,
                        heats=len(e), partial=bool(hi < lo + pd.Timedelta(days=7)), provenance="simulated"))
            lo += pd.Timedelta(days=7)
        return out
    return s.cached(("carbon_trend", now), build)


def overview(s, now):
    # Actions are overlaid after retrieving the cached numeric payload.
    def build():
        d = daily_visible(s, now)
        h = visible_heats(s, now)
        today_h = h.loc[h.start >= now.normalize()]
        baseline = d.loc[(d.phase == "baseline") & d.production_day]
        baseline_sec = baseline.sec_kwh_per_t_good.mean()
        # A partial production day swings with the first (cold-crucible) heats, so the
        # tile always uses complete production days.
        recent = d.loc[(d.date < now.date()) & d.production_day].tail(7)
        sec = recent.kwh.sum() / recent.good_t.sum() if recent.good_t.sum() > 0 else None
        week = readings(s, now, now - pd.Timedelta(days=7))
        pk = (week.index.hour >= s.cfg.tariff.peak_window[0]) & (week.index.hour < s.cfg.tariff.peak_window[1])
        peak_share = week.loc[pk, "incomer_kw"].sum() / week.incomer_kw.sum() if week.incomer_kw.sum() else None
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
        savings = mvdata["verified_saving_rs_month"] / 100000
        vw = mvdata["verified_window"]
        fu = mvdata["verified"].get("fractional_uncertainty_90")

        def fmt(value, digits=3):
            return f"{value:.{digits}f}" if value is not None and np.isfinite(value) else "—"

        def tile(id, label, value, unit, context, delta="", good=None, digits=1):
            return dict(id=id, label=label, value=value, unit=unit, display=f"{value:,.{digits}f}" if value is not None and np.isfinite(value) else "—", delta_label=delta, delta_good=good, context=context, provenance="simulated")
        improvement = 1 - sec / baseline_sec if sec is not None and np.isfinite(baseline_sec) else None
        carbon_now, carbon_base = pp.get("total_t_co2_per_t"), pp_base.get("total_t_co2_per_t")
        kpis = [tile("sec", "Energy per tonne good castings", sec, "kWh/t", f"Last 7 full production days. Baseline-phase mean {baseline_sec:,.0f} kWh/t.", f"{improvement:.1%} better" if improvement is not None else "Insufficient production", improvement >= 0 if improvement is not None else None, 0),
            tile("savings_month", "Verified savings, last 30 days", savings, "₹ lakh", f"IPMVP Option C on {vw['days']} reporting days to {vw['end']}; today excluded." if vw["days"] else "No complete reporting-period days yet.", f"±{fu:.0%} at 90% confidence" if fu is not None and np.isfinite(fu) and vw["days"] else ""),
            tile("peak_share", "Peak energy share", peak_share, "%", f"Last 7 days; baseline {baseline.peak_share.mean():.1%}", digits=3),
            tile("carbon", "Carbon intensity", carbon_now, "tCO₂/t", f"Last 30 days: CBAM embedded {fmt(pp.get('cbam_embedded_t_co2_per_t'))} + electricity (indirect) {fmt(pp.get('indirect_t_co2_per_t'))}.", f"was {carbon_base:.3f}" if carbon_now is not None and carbon_base is not None else "", bool(carbon_now <= carbon_base) if carbon_now is not None and carbon_base is not None else None, digits=3),
            tile("pf", "Power factor", pf, "", "Energy-weighted billing PF, last 7 days.", f"was {pf_base:.3f}" if pf is not None and pf_base is not None else "", bool(pf >= pf_base) if pf is not None and pf_base is not None else None, digits=3)]
        if peak_share is not None:
            kpis[2]["value"] = peak_share * 100
            kpis[2]["display"] = f"{peak_share * 100:.1f}"
            base_peak = baseline.peak_share.mean()
            if np.isfinite(base_peak):
                kpis[2].update(delta_label=f"{(base_peak - peak_share) * 100:.1f} pp lower", delta_good=bool(peak_share <= base_peak))
        load = readings(s, now, now.normalize()).resample("15min").mean()
        actual = pd.DataFrame(dict(incomer_kw=load.incomer_kw, furnace_kw=load.furnace, other_kw=load.incomer_kw - load.furnace))
        sched = schedule(s, now, day=now.date())
        # Forecast is explicitly a planned furnace profile plus a historical base.
        planned_furnace = annual.furnace_profile(s.round1["optimised_heat_hours"], s.cfg.urjalens.furnace_sec_kwh_per_t, s.cfg) if now.day_of_week != 6 else np.zeros(96)
        historic_base = (week.incomer_kw - week.furnace).clip(lower=0).groupby(week.index.hour * 4 + week.index.minute // 15).mean()
        plan = [dict(ts=t.isoformat(), plan_kw=float(planned_furnace[i] + historic_base.get(i, 0)), provenance="modelled") for i, t in enumerate(pd.date_range(now.normalize(), now.normalize() + pd.Timedelta(days=1), inclusive="left", freq="15min")) if t > now]
        today_findings = findings(s, now, "today")
        health = detectives.machine_health(readings(s, now), s.cfg, max(s.dataset.readings.index[0], now - pd.Timedelta(days=1)), now, heats=h) if len(week) else [dict(channel=c, label=CHANNEL_LABELS[c], status="warning", note="No observations before the replay clock.") for c in CHANNELS]
        return dict(now=now.isoformat(), date=str(now.date()), kpis=kpis,
            load=dict(resolution="15min", points=points(actual), plan=plan, bands=bands(now.date(), s.cfg), contract_demand_kw=s.cfg.plant.contract_demand_kva * s.cfg.urjalens.power_factor, provenance="simulated", plan_provenance="modelled"),
            annotations=_annotations(today_findings, now),
            heats_today=dict(done=len(today_h), planned=s.cfg.plant.heats_per_day if now.day_of_week != 6 else 0, in_peak=sum(_in_peak(r, s.cfg) for r in today_h.itertuples()), provenance="simulated"),
            actions=[], machine_health=health, schedule=dict(day=sched["day"], is_today=sched["day"] == str(now.date()), baseline=sched["result"]["baseline_starts"], optimised=sched["result"]["starts"], saving_rs_day=sched["result"]["saving_rs"], heats_moved_out_of_peak=sched["result"]["heats_moved_out_of_peak"], heat_minutes=sched["inputs"]["heat_minutes"], provenance="modelled"),
            passport=dict(actual_t_co2_per_t=pp.get("total_t_co2_per_t"), cbam_embedded_t_co2_per_t=pp.get("cbam_embedded_t_co2_per_t"), indirect_t_co2_per_t=pp.get("indirect_t_co2_per_t"), status_label="Simulated · unverified", provenance="simulated"))
    result = dict(s.cached(("overview", now), build))
    result["actions"] = ranked(s, now)
    return result


def _span(plan):
    starts = plan["result"]["starts"]
    if not starts:
        return "the shift start"
    first = pd.Timestamp(starts[0]).tz_convert(TZ)
    last = pd.Timestamp(starts[-1]).tz_convert(TZ) + pd.Timedelta(minutes=plan["inputs"]["heat_minutes"])
    return f"{first:%H:%M} to {last:%H:%M}"


def _annotations(today_findings, now, k=4):
    # The k most valuable root causes today (two detectives can name the same
    # one, e.g. cooling idle and cooling after-run), each marked once at its
    # earliest evidence window, then shown in time order.
    picked, roots = [], set()
    for f in sorted(today_findings, key=lambda f: f["rs_per_month"] * f["confidence"], reverse=True):
        starts = [pd.Timestamp(e["start"]) for e in f["evidence"] if pd.Timestamp(e["start"]) >= now.normalize()]
        if not starts or f["root_cause"] in roots or any(f["title"] == p["label"] for p in picked):
            continue
        roots.add(f["root_cause"])
        picked.append(dict(ts=min(starts).isoformat(), label=f["title"], kind="waste"))
        if len(picked) == k:
            break
    return sorted(picked, key=lambda a: a["ts"])


def _in_peak(h, cfg):
    day = h.start.normalize()
    return h.start < day + pd.Timedelta(hours=cfg.tariff.peak_window[1]) and h.end > day + pd.Timedelta(hours=cfg.tariff.peak_window[0])


def heat_number(value):
    if value is None or pd.isna(value):
        return None
    try:
        return int(str(value).rsplit("-", 1)[-1])
    except (TypeError, ValueError):
        return None


# Assumption: a logged heat drawing more than 1.6x its grade's melt benchmark is
# almost always two furnace cycles detected as one (no full power-off between them).
MERGED_HEAT_SEC_RATIO = 1.6


def heat_record(row, cfg):
    d = row.to_dict()
    d.update(heat_no=heat_number(row.heat_no), heat_ref=row.heat_no)
    flag = row.get("log_flag") if row.get("log_flag") != "ok" else None
    benchmark = cfg.twin.melt_kwh_per_t.get(row.get("grade"))
    if flag is None and benchmark and pd.notna(row.get("sec_kwh_per_t")) and row.sec_kwh_per_t > MERGED_HEAT_SEC_RATIO * benchmark:
        flag = "possible_merged"
    d.update(in_peak=_in_peak(row, cfg), shift="A" if row.start.hour < 14 else "B", flag=flag, provenance="simulated")
    return jsonsafe(d)


def detection_scores(h, truth):
    # The engine reports *_pct errors in percent; the API contract (README §4)
    # keeps every *_pct field a fraction, so 0.06 % travels as 0.0006.
    score = heat_engine.score_detection(h, truth)
    return {k: (v / 100 if k.endswith("_pct") and v is not None and np.isfinite(v) else v) for k, v in score.items()}


def heats(s, now, start, end):
    h = visible_heats(s, now)
    selected = h.loc[(h.start >= start) & (h.start < end)]
    # Averages leave out heats flagged as possible merges; the table still lists them.
    def clean(frame):
        bench = frame.grade.map(s.cfg.twin.melt_kwh_per_t)
        return frame.loc[~(frame.sec_kwh_per_t > MERGED_HEAT_SEC_RATIO * bench)]
    stats = clean(selected)
    by_grade = [dict(grade=g, heats=len(v), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), target_sec_kwh_per_t=s.cfg.twin.melt_kwh_per_t.get(g), provenance="simulated") for g, v in stats.groupby("grade")]
    shifts = stats.assign(shift=np.where(stats.start.dt.hour < 14, "A", "B"))
    by_shift = [dict(shift=g, heats=len(v), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), mean_hold_min=v.hold_min.mean(), provenance="simulated") for g, v in shifts.groupby("shift")]
    hc = clean(h)
    trend = [dict(date=str(day), mean_sec_kwh_per_t=v.sec_kwh_per_t.mean(), mean_hold_min=v.hold_min.mean(), heats=len(v), provenance="simulated") for day, v in hc.groupby(hc.start.dt.date)]
    truth = s.dataset.truth_heats.loc[s.dataset.truth_heats.end <= now]
    detection = detection_scores(h, truth)
    return dict(heats=[heat_record(row, s.cfg) for _, row in selected.iterrows()], by_grade=by_grade, by_shift=by_shift, trend=trend, detection={**detection, "provenance": "simulated"}, provenance="simulated")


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
    target = s.cfg.twin.melt_kwh_per_t.get(row.grade)
    waste = max(0, row.kwh - target * row.tonnes) if target and pd.notna(row.tonnes) else None
    return dict(heat=heat_record(row, s.cfg), trace=points(r[["furnace"]].rename(columns={"furnace": "furnace_kw"})), phases=phases,
        benchmark_sec_kwh_per_t=target, waste_kwh=waste, waste_rs=waste * s.cfg.tariff.energy_rs_per_kvah / s.cfg.urjalens.power_factor if waste is not None else None, provenance="simulated")


def timeseries(s, now, channels, start, end, res):
    r = readings(s, min(now, end), start)[channels]
    resolutions = ["1min", "15min", "1h", "1d"]
    while True:
        frame = aggregate.to_resolution(r, res)
        if len(frame) <= 5000 or res == "1d":
            break
        res = resolutions[resolutions.index(res) + 1]
    return dict(resolution=res, columns=channels, points=points(frame), provenance="simulated")


def renewables_response(s, now, kwp=None, solar_share=None):
    key = ("renewables", now, kwp, solar_share)
    def build():
        # Use the startup reporting-period sweep only once that period is complete;
        # otherwise redo it on visible reporting data (or preceding visible days).
        r = readings(s, now)
        lo = max(s.dataset.readings.index[0], now.normalize() - pd.Timedelta(days=29))
        load = r.loc[(r.index >= lo) & (r.index < now.normalize()), "incomer_kw"].resample("15min").mean()
        if len(load) < 7 * 96:
            solar = dict(rows=[], recommended_kwp=None, roof_limit_kwp=s.cfg.solar.roof_area_m2 / s.cfg.solar.m2_per_kwp, assumptions=["At least 7 complete visible days required."], provenance="modelled")
            return dict(solar=solar, selected=None, day_profile=[], schedule_with_solar=dict(saving_rs_day_extra=None, optimised=[]), open_access=s.open_access, fuel_switch=s.fuel_switch, water=s.water, provenance="modelled")
        missing_slots = int(load.isna().sum())
        load = load.fillna(load.groupby(load.index.hour * 60 + load.index.minute).transform("mean")).fillna(load.mean())
        sizes = None if kwp is None else np.r_[np.linspace(0, s.cfg.solar.roof_area_m2 / s.cfg.solar.m2_per_kwp, 21), kwp]
        solar = renewables.solar_sweep(load, s.cfg, sizes)
        solar["assumptions"].append(f"Representative modelled load: {missing_slots} missing slots filled using visible time-of-day means, solely for solar screening.")
        chosen = solar["recommended_kwp"] if kwp is None else kwp
        selected = next(row for row in solar["rows"] if np.isclose(row["kwp"], chosen))
        prod = daily_visible(s, now)
        dates = prod.loc[(prod.date < now.date()) & prod.production_day, "date"]
        typical = dates.iloc[-1] if len(dates) else load.index[-1].date()
        profile = load.loc[load.index.date == typical]
        solar_plan = schedule(s, now, {"solar_kwp": chosen})
        unaware = solar_plan.get("solar_unaware_cost_rs")
        synergy = unaware - solar_plan["result"]["cost_rs"] if unaware is not None and np.isfinite(solar_plan["result"]["cost_rs"]) else None
        # Default the fuel-switch "solar mix" case to the selected system's real share
        # of plant electricity, so it is not silently identical to the grid case.
        share = solar_share
        if share is None:
            annual_load = float(load.mean()) * 8760
            share = min(1.0, selected["self_kwh"] / annual_load) if annual_load > 0 else 0.0
        return dict(solar=solar, selected=selected, day_profile=points(pd.DataFrame(dict(load_kw=profile, pv_kw=renewables.pv_profile(profile.index, chosen, s.cfg)))),
            schedule_with_solar=dict(saving_rs_day_extra=synergy, optimised=solar_plan["result"]["starts"], solar_share=share,
                note=(f"Extra value of moving heats into solar hours, on top of the {chosen:,.0f} kWp system's own saving: the solar-aware plan's grid cost compared with the regular plan's grid cost under the same PV output. It can be added to the solar saving."
                      if synergy is None or synergy >= 1 else
                      f"No extra scheduling value: the regular plan already runs heats back to back from {_span(solar_plan)}, covering the whole solar window, so a solar-aware plan has nothing left to move. The {chosen:,.0f} kWp system's own saving above is the full solar benefit."),
                provenance="modelled"),
            open_access=s.open_access, fuel_switch=renewables.fuel_switch(s.cfg.plant.production_days_per_year * s.cfg.plant.heats_per_day * s.cfg.plant.tonnes_per_heat, s.cfg, solar_share=share), water=s.water, provenance="modelled")
    return s.cached(key, build)


def impact(s):
    scale = annual.scale_up(s.round1)
    def renamed(v):
        return dict(gwh_yr=v["gwh_saved"], t_co2_yr=v["t_co2_saved"], rs_crore_yr=v["rs_crore_saved"], provenance="modelled")
    return dict(round1=s.round1, monte_carlo=s.mc, tornado=s.tornado, scale=dict(plants=1000, **renamed(scale["base"]), conservative=renamed(scale["conservative"])), provenance="modelled")


def assumptions(cfg=DEFAULT):
    result = []
    def unit(name):
        return next((u for suffix, u in [("_kw", "kW"), ("_kva", "kVA"), ("_rs", "₹"), ("_min", "min"), ("_h", "h"), ("_pct", "fraction"), ("_t", "t"), ("_kwh_per_t", "kWh/t"), ("_rs_per_kvah", "₹/kVAh")] if name.endswith(suffix)), None)
    for field in fields(cfg):
        block = getattr(cfg, field.name)
        for f in fields(block):
            result.append(dict(group=type(block).__name__, name=f.name, value=jsonsafe(getattr(block, f.name)), unit=unit(f.name), provenance="assumption", source="Round-1 model" if field.name in ("plant", "baseline", "urjalens", "conservative", "tariff") else "UrjaLens assumption"))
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
