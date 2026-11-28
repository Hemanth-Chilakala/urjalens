"""Write docs/VALIDATION.md from a running UrjaLens API, so every number is reproducible.

Usage (repo root, with the API running):
    python scripts/validation_report.py [--base http://127.0.0.1:7860]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
LABELS = {
    "sunday_compressor": "Compressor left on over a Sunday", "air_leaks": "Compressed-air leaks",
    "peak_melting": "Heats pushed into a peak band", "long_holding": "Long furnace holding",
    "apfc_failure": "APFC stage failure (low PF)", "compressor_slippage": "Compressor not isolated overnight",
    "office_anomaly": "Unscheduled auxiliary load", "cooling_overnight": "Cooling interlock bypassed overnight",
    "demand_spike": "15-min demand spike near contract demand",
}


def get(base: str, path: str) -> dict:
    with urlopen(f"{base}/api/{path}", timeout=180) as response:
        return json.load(response)


def pct(value, digits=1):
    return "—" if value is None else f"{value * 100:.{digits}f}%"


def num(value, digits=0):
    return "—" if value is None else f"{value:,.{digits}f}"


def lakh(value):
    return "—" if value is None else f"₹{value / 1e5:,.1f} lakh"


def _range(rung: dict) -> str:
    low, high = rung.get("low_rs_yr"), rung.get("high_rs_yr")
    if low is not None and high is not None:
        return f" ({lakh(low)}–{lakh(high)})"
    if low is not None:
        return f" (conservative case {lakh(low)})"
    return ""


def build(base: str) -> str:
    health, plant, v, m, sched, impact = (get(base, p) for p in ("health", "plant", "validation", "mv", "schedule/tomorrow", "impact"))
    products = {p["key"]: get(base, f"carbon/passport?product={p['key']}") for p in get(base, "carbon/products")}
    t = plant["tariff"]
    rd, uci_mv = v["real_data"], v["real_data"]["mv"]
    hd, det = v["heat_detection"], v["detectives"]
    model, verified, window, rec = m["model"], m["verified"], m["verified_window"], m.get("reconciliation") or {}
    scen = {s["key"]: s for s in impact["scenarios"]}
    tn, r1 = scen["tn_ht"], scen["round1"]
    tests = v.get("tests")
    tests_text = f"{tests['passed']}/{tests['total']} passed ({tests['run_at']})" if tests else "run `python scripts/test_report.py`"
    matched = round(hd["recall"] * hd["n_true"])
    missed, extra = hd["n_true"] - matched, hd["n_detected"] - matched
    res, ref, cyc = sched["result"], sched["reference"], sched["heat_cycle"]
    sg = products.get("sg_fitting") or next(iter(products.values()))
    excluded = m.get("excluded_days") or []
    peaks = ", ".join(f"{b['start_hour']:02.0f}–{b['end_hour']:02.0f}" for b in t["bands"] if b["band"] == "peak")
    lines = [
        "# UrjaLens validation report",
        "",
        f"Generated from the running API (`scripts/validation_report.py`) on the demo clock **{health['now'][:16].replace('T', ' ')} IST**, "
        f"dataset `{health['dataset']}` ({health['readings_rows']:,} one-minute rows, {health['data_start'][:10]} to {health['data_end'][:10]}). "
        "The digital twin is deterministic: rerunning on the same date gives the same numbers; on another date the 120-day window shifts and figures move slightly.",
        "",
        "Every figure carries one of four provenance labels: **measured** (real meter data), **simulated** (digital twin), "
        "**modelled** (annual model, scheduler) and **assumption** (configuration). This report keeps them apart. "
        "**All foundry operating data is simulated**; the only measured data is the public Korean steel-plant dataset in section 1.",
        "",
        "## Summary",
        "",
        "| Claim | Evidence | Provenance | Result |",
        "| --- | --- | --- | --- |",
        f"| The meter analytics work on real industrial data | UCI Steel Industry Energy Consumption (35,040 readings) | measured | PF {num(rd['power_factor'].get('energy_weighted_pf'), 3)}; daily M&V fit CV(RMSE) {pct(uci_mv['cv_rmse'])}, which **fails** the prototype's 25% criterion (no production driver in the data) |",
        f"| Heats are found from the furnace power signature alone | {hd['n_true']:,} ground-truth heats in the twin | simulated | precision {pct(hd['precision'])}, recall {pct(hd['recall'])}, median heat-energy error {pct(hd['median_abs_kwh_err_pct'], 2)} |",
        f"| The waste detectives find injected faults | {det['overall_counts']['total']} labelled events | simulated | {det['overall_counts']['detected']} of {det['overall_counts']['total']} found (false alarms on clean days not yet scored) |",
        f"| Savings can be estimated with a production-adjusted baseline | {model['n']} baseline days, {window['days']} usable reporting days | simulated | {pct(verified['avoided_pct'])} less electricity than the adjusted baseline, ±{pct(verified['fractional_uncertainty_90'], 0)} (90%, regression only); fit meets the prototype daily criteria |",
        f"| The heat scheduler is correct and its saving is fair | MILP vs Round-1 DP; feasible reference plan | modelled | MILP = DP on {v['scheduler']['cases_checked']} cases; next production day saves ₹{num(res['saving_rs'])}/day vs a {'feasible' if ref['feasible'] else 'INFEASIBLE'} tariff-blind reference |",
        f"| The annual case holds on the real state tariff | Annual model on {t['name']} | modelled | {lakh(tn['bill_saved_rs'])}/yr ({pct(tn['bill_saved_pct'])} of the bill), payback {num(tn['payback_months'], 1)} months |",
        f"| Round-1 numbers are reproducible | Annual model on the Round-1 tariff | modelled | {'reproduced exactly' if v['round1_reproduced'] else 'NOT reproduced'}: {lakh(r1['bill_saved_rs'])}/yr ({pct(r1['bill_saved_pct'])}) |",
        f"| The carbon worksheet keeps the CBAM boundary | Ductile-iron fitting, last 30 days | simulated | CBAM embedded {num(sg['cbam_embedded_t_co2_per_t'], 3)}, electricity {num(sg['indirect_t_co2_per_t'], 3)}, total {num(sg['total_t_co2_per_t'], 3)} t CO₂/t good |",
        f"| The code is tested | engine + API + bot suites | — | {tests_text} |",
        "",
        "## 1. Real meter data: UCI steel plant (measured)",
        "",
        "DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 "
        "(`data/public/uci_steel_industry/`). It is not a foundry and has no production log, so it tests the meter analytics, not UrjaLens savings.",
        "",
        "| Check | Result |",
        "| --- | --- |",
        f"| Energy-weighted billing power factor | {num(rd['power_factor'].get('energy_weighted_pf'), 3)} |",
        f"| Share of energy in the TN peak bands ({peaks}), applied as a counterfactual | {pct(rd['tod'].get('peak_kwh_share'))} |",
        f"| Night idle base load (median) | {num(rd['idle_baseload'].get('night_median_kw'), 1)} kW |",
        f"| Load factor | {pct(rd['demand'].get('load_factor'))} |",
        f"| M&V regression features | {', '.join(uci_mv['features'])} |",
        f"| R² / CV(RMSE) / NMBE | {uci_mv['r2']:.3f} / {pct(uci_mv['cv_rmse'])} / {pct(uci_mv['nmbe'])} |",
        f"| Prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE within ±10%) | {'met' if uci_mv['ashrae']['cv_rmse_ok'] and uci_mv['ashrae']['nmbe_ok'] else '**not met**'} |",
        "",
        f"**What the failed fit means.** With only weekday and load-type minutes, a daily model explains {pct(uci_mv['r2'], 0)} of the variance. "
        f"A CV(RMSE) of {pct(uci_mv['cv_rmse'])} is too high to estimate savings at this plant with these drivers. One plausible reason is the missing production driver. "
        "That is why UrjaLens asks for a ten-second heat log (heat number, grade, weight) over WhatsApp: tonnes tapped is the driver that makes a whole-facility baseline work in a foundry.",
        "",
        "The 25% / ±10% daily limits are this project's acceptance criteria, interpolated between published hourly and monthly guidance; they are not a certification.",
        "",
        "## 2. Heat detection against twin ground truth (simulated)",
        "",
        "Heats are found from the furnace CT channel alone with a hysteresis state machine (off → melt → hold → off) and matched to the operator log by tap time.",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Ground-truth heats / detected | {hd['n_true']:,} / {hd['n_detected']:,} |",
        f"| Precision / recall / F1 | {pct(hd['precision'])} / {pct(hd['recall'])} / {hd['f1']:.3f} |",
        f"| Median / p95 absolute heat-energy error | {pct(hd['median_abs_kwh_err_pct'], 2)} / {pct(hd['p95_abs_kwh_err_pct'], 2)} |",
        f"| Median absolute start and hold-time error | {hd['median_abs_start_err_min']:.0f} min / {hd['median_abs_hold_err_min']:.0f} min |",
        "",
        f"The {missed} missed and {extra} extra detections are boundary cases: two back-to-back heats with no full power-off between them read as one, "
        "or a long charging pause reads as two. A merged heat is flagged on the Heats page and left out of the specific-energy averages. "
        "This is a test on the twin, not on an unseen plant.",
        "",
        "## 3. Waste detectives against injected events (simulated)",
        "",
        "| Injected event | Events | Detected |",
        "| --- | --- | --- |",
        *[f"| {LABELS.get(k, k)} | {c['total']} | {c['detected']} |" for k, c in det["by_type"].items()],
        "",
        "Detection requires the expected detective, the right channel and overlapping time. Several event types have a single example, "
        "so this shows each rule fires; it does not estimate field accuracy. The false-alarm rate per clean shift is not yet scored. "
        "Findings are grouped by root cause so one physical problem is one action, and the open-opportunity total counts each cause once. "
        "A demand spike is shown as a *risk if repeated*, priced above the 90% billing floor, and is not added to the opportunity total.",
        "",
        "## 4. Savings estimated on the twin (simulated)",
        "",
        f"Whole-facility daily regression in the style of IPMVP Option C. Baseline: the metering-only period. Reporting: {window['start']} to {window['end']}, "
        "all measures in place, with realistic slippage (the compressor is left on about one night in ten, holding time still varies).",
        "",
        "| Item | Value |",
        "| --- | --- |",
        f"| Model | kWh/day = {model['intercept']:,.0f} + " + " + ".join(f"{c:,.1f} × {f}" for f, c in model["coef"].items()) + " |",
        f"| Baseline days n / effective n (lag-1 autocorrelation {model['rho']:.2f}) | {model['n']} / {model['n_effective']:.1f} |",
        f"| R² / CV(RMSE) / NMBE | {model['r2']:.4f} / {pct(model['cv_rmse'])} / {pct(model['nmbe'])} |",
        f"| Prototype daily fit criteria | {'met' if model['ashrae']['cv_rmse_ok'] and model['ashrae']['nmbe_ok'] else 'not met'} |",
        f"| Usable reporting days | {window['days']} |",
        f"| Estimated avoided electricity | {num(verified['avoided_kwh'])} kWh, {pct(verified['avoided_pct'])} of the adjusted baseline (30-day equivalent {num(window.get('kwh_30d_equivalent'))} kWh) |",
        f"| Regression uncertainty, 90% | ±{num(verified['absolute_uncertainty_kwh_90'])} kWh (±{pct(verified['fractional_uncertainty_90'], 0)}) |",
        f"| Estimated value of the avoided electricity | {lakh(verified['avoided_rs'])} at each day's simulated TN energy rate |",
        "",
        "**Data-quality gate.** A day is used only if at least 95% of its minutes have meter data, its detected heats explain at least 97% of furnace kWh "
        f"and at least 90% of heats are logged. {len(excluded)} days were excluded" + (": " + "; ".join(f"{d['date']} ({d['reason']})" for d in excluded) + "." if excluded else "."),
        "",
        "**Uncertainty.** The band uses the ASHRAE Guideline 14 form with autocorrelation, ΔE/E = 1.26·t·CV·√[(n/n′)(1+2/n′)(1/m)]/F. "
        "It covers regression error only: meter error, non-routine changes and the twin's own simplifications are not in it.",
        "",
        f"**Why kWh per tonne in the model ({model['coef'].get('liquid_t', 0):,.0f}) is below the furnace's own ~615–650 kWh/t.** "
        "Part of each heat's energy is fixed per heat (ramp, holding, lid losses), and the number of heats moves almost in step with tonnes. "
        "With only 10–13 heats a day, that per-heat energy is absorbed by the production-day term; heats per day was rejected as a second driver because it is collinear with tonnes "
        "(variance inflation above 10) and flipped the tonne coefficient negative. The adjusted baseline is unaffected; the coefficient should not be read as furnace SEC.",
        "",
        "**The twin is cleaner than a real plant.** A daily CV(RMSE) of a few per cent is far tighter than a real foundry would show; "
        "expect a wider band on site (compare section 1).",
        "",
    ]
    if rec:
        lines += [
            "### Reconciliation with the annual model (TN tariff)",
            "",
            "| Per 30 days | Annual model (base case) | Estimated on the twin |",
            "| --- | --- | --- |",
            f"| Energy saved | {num(rec['modelled_kwh_month'])} kWh | {num(rec['verified_kwh_month'])} kWh ({pct(rec['verified_share'], 0)}) |",
            f"| Value of energy measures | {lakh(rec['energy_measures_rs_month_modelled'])} | {lakh(rec['verified_rs_month'])} |",
            *[f"| {x['measure']} | {lakh(x['rs_month_modelled'])} | Not a kWh saving. Checked from the {x['verified_by'][0].lower() + x['verified_by'][1:]} |" for x in rec.get("tariff_measures", [])],
            "",
            rec["note"],
            "",
        ]
    lines += [
        "## 5. Heat scheduler (modelled)",
        "",
        "A mixed-integer programme (scipy / HiGHS) on 10-minute slots with mould-readiness, floor-buffer, power-supply and per-slot contract-demand constraints. "
        f"Each heat uses the twin's furnace physics: a {cyc['minutes']}-minute cycle including the tap (p75 of simulated heats) with "
        f"per-slot power {', '.join(f'{x:,.0f}' for x in cyc['profile_kw'])} kW ({num(cyc['kwh_per_heat'], 1)} kWh per heat).",
        "",
        f"**The saving is measured against a fair reference.** The reference is the {ref['method']}, under the same constraints. "
        "The plant's usual start hours on their own are not a valid plan with a real heat cycle: "
        + "; ".join(ref.get("configured_violations") or ["none"]) + ".",
        "",
        "| Next production day | Value |",
        "| --- | --- |",
        f"| Day | {sched.get('day_label') or sched['day']}" + (f" (rolled from {sched['rolled_from']}, a non-production day)" if sched.get("rolled_from") else "") + " |",
        f"| Heats | {sched['inputs']['n_heats']} |",
        f"| Reference plan | {'feasible' if ref['feasible'] else 'infeasible'} |",
        f"| Solver status / time | {res['status']} / {res['solve_ms']:.0f} ms |",
        f"| Peak-band starts moved | {res['heats_moved_out_of_peak']} |",
        f"| Energy-cost saving vs the reference | ₹{num(res['saving_rs'])}/day (₹{num((sched.get('annual_saving_rs') or 0) / 1e5, 1)} lakh/yr) |",
        "",
        f"Under the TN tariff both peaks ({peaks}) fall inside the 06:00–22:00 two-shift day, and {sched['inputs']['n_heats']} heats of {cyc['minutes']} minutes need most of it, "
        "so some heats must melt in a peak band. Scheduling is therefore worth far less here than in Round 1 (one evening peak, 60-minute heats). "
        "The MILP's optimum equals the Round-1 hourly dynamic programme on the cross-check cases.",
        "",
        "## 6. Annual model and the savings ladder (modelled)",
        "",
        "| Scenario | Bill saving / yr | Bill reduction | kWh saved | t CO₂ saved | Payback (all capex) |",
        "| --- | --- | --- | --- | --- | --- |",
        *[f"| {s['label']} | {lakh(s['bill_saved_rs'])} | {pct(s['bill_saved_pct'])} | {num(s['kwh_saved'])} | {num(s['t_co2_saved'])} | {num(s['payback_months'], 1)} months |" for s in impact["scenarios"]],
        "",
        "TN measures (sequential attribution, each credited only with its incremental saving):",
        "",
        "| Measure | kWh / yr | ₹ / yr |",
        "| --- | --- | --- |",
        *[f"| {x['measure']} | {num(x['kwh_saved'])} | {lakh(x['rs_saved'])} |" for x in impact["scenarios_measures"]["tn_ht"]],
        "",
        "Power-factor tuning is worth ₹0 on a TN HT bill while PF stays at or above the penalty threshold, and demand reductions below the "
        f"{num(t['demand_floor_kva'])} kVA billing floor save nothing. The Round-1 figures used an illustrative kVAh tariff with a single evening peak and are kept only for reproducibility.",
        "",
        "Each rung of the savings ladder answers a different question; they are not added together:",
        "",
        "| Rung | ₹ / yr | Basis |",
        "| --- | --- | --- |",
        *[f"| {x['label']} | {lakh(x['value_rs_yr'])}" + _range(x) + f" | {x['basis']} |" for x in impact["ladder"]],
        "",
        f"Monte Carlo: {impact['monte_carlo']['label']}. {impact['monte_carlo']['basis']} "
        "Its P50 sits below the base case because the draws assume only partly sustained operating gains (mode 90%, range 60–100%).",
        "",
        f"Scale-up: {impact['scale']['method']} Result: {num(impact['scale']['gwh_yr'])} GWh, {num(impact['scale']['t_co2_yr'])} t CO₂ and ₹{num(impact['scale']['rs_crore_yr'])} crore a year.",
        "",
        "## 7. Carbon worksheet (simulated)",
        "",
        "| Product | CN | CBAM embedded (direct + pig-iron precursor) | Other upstream (FeSi/FeSiMg, not CBAM) | Electricity (indirect) | Total | kWh / t good |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        *[f"| {p['product']} | {p['cn_code']} | {num(p['cbam_embedded_t_co2_per_t'], 3)} | {num(p.get('other_upstream_t_co2_per_t'), 3)} | {num(p['indirect_t_co2_per_t'], 3)} | {num(p['total_t_co2_per_t'], 3)} | {num(p['electricity_kwh_per_t'])} |" for p in products.values()],
        "",
        f"t CO₂ per t good casting, last 30 days. Grid factor: {sg.get('grid_ef_source') or num(sg['grid_ef_t_per_mwh'], 3)}. "
        "For iron and steel goods CBAM counts direct and relevant precursor emissions; electricity is reported separately for the buyer's Scope 3. "
        "The precursor share comes from an assumed charge mix, so the CBAM-relevant figure is not yet measured: logging the charge make-up per heat is a pilot item. "
        "The CN heading check is illustrative and is not a customs classification. This is a worksheet, not a CBAM declaration: actual embedded values need determination and verification under the CBAM rules.",
        "",
        "## 8. Tariff used",
        "",
        f"**{t['name']}**: billed in {t['billing_unit']} at ₹{t['energy_rs_per_unit']:.2f}; demand ₹{t['demand_rs_per_kva_month']:,.0f}/kVA-month on the higher of the 15-minute MD and "
        f"{pct(t['demand_floor_share'], 0)} of sanctioned demand ({num(t['demand_floor_kva'])} kVA); PF penalty only below {t['pf_penalty_below']}. ToD bands: "
        + ", ".join(f"{b['start_hour']:02.0f}–{b['end_hour']:02.0f} ×{b['multiplier']:.2f}" for b in t["bands"]) + ".",
        "",
        f"Source: {t.get('source', '—')}. {t.get('note', '')} Confirm every element against the current TNERC tariff order and the plant's own bill before quoting rupees.",
        "",
        "## 9. Automated tests",
        "",
    ]
    if tests:
        lines += ["| Suite | Passed | Total | Seconds |", "| --- | --- | --- | --- |",
                  *[f"| {name} | {s['passed']} | {s['total']} | {s['seconds']} |" for name, s in tests.get("suites", {}).items()],
                  "", f"Run at {tests['run_at']} on Python {tests.get('python', '—')} (`python scripts/test_report.py`).", ""]
    else:
        lines += ["Run `python scripts/test_report.py` to record a run.", ""]
    lines += [
        "## 10. What this prototype does not prove",
        "",
        "- **No Indian plant has run UrjaLens.** All foundry operating data comes from the digital twin. The DISCOM HT load-survey importer (`realdata.py`) is ready for a first pilot replay.",
        "- **Output and quality are assumed, not measured.** The twin keeps heats, tonnes and a fixed 65% casting yield the same before and after; a pilot must log good tonnes and rejects.",
        "- **The twin is less noisy than a real plant**, so its M&V uncertainty is optimistic (section 4).",
        "- **Detective accuracy** is shown on injected events only; false alarms per shift on clean days are not yet scored.",
        "- **Tariff and grid factor:** the TN HT details and the CEA v22 factor must be confirmed against the current TNERC order and the CEA publication.",
        "- **Carbon precursors** come from an assumed charge mix; the CN heading check is not a customs classification.",
        "- **Green open access** charges other than the published additional surcharge are placeholders that need a supplier quote.",
        "- **WhatsApp copy** in Tamil, Hindi, Kannada and Telugu is machine-drafted and awaits native-speaker review (`docs/TRANSLATIONS.md`). "
        "Business-initiated messages need Meta-approved templates (`docs/WHATSAPP_TEMPLATES.md`); they are drafted, not registered.",
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:7860")
    args = parser.parse_args()
    target = ROOT / "docs" / "VALIDATION.md"
    target.write_text(build(args.base.rstrip("/")), encoding="utf-8", newline="\n")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
