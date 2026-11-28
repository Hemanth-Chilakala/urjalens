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
    "peak_melting": "Heats pushed into the evening peak", "long_holding": "Long furnace holding",
    "apfc_failure": "APFC stage failure (low PF)", "compressor_slippage": "Compressor not isolated overnight",
    "office_anomaly": "Unscheduled auxiliary load", "cooling_overnight": "Cooling interlock bypassed overnight",
    "demand_spike": "15-min demand spike near contract demand",
}


def get(base: str, path: str) -> dict:
    with urlopen(f"{base}/api/{path}", timeout=120) as response:
        return json.load(response)


def pct(value, digits=1):
    return "—" if value is None else f"{value * 100:.{digits}f}%"


def num(value, digits=0):
    return "—" if value is None else f"{value:,.{digits}f}"


def lakh(value):
    return "—" if value is None else f"₹{value / 1e5:,.1f} lakh"


def build(base: str) -> str:
    health, v, m, sched, impact = (get(base, p) for p in ("health", "validation", "mv", "schedule/tomorrow", "impact"))
    rd, uci_mv = v["real_data"], v["real_data"]["mv"]
    hd, det = v["heat_detection"], v["detectives"]
    model, verified, rec = m["model"], m["verified"], m.get("reconciliation") or {}
    r1 = impact["round1"]
    tests = v.get("tests")
    tests_text = f"{tests['passed']}/{tests['total']} passed ({tests['run_at']})" if tests else "run `python scripts/test_report.py`"
    matched = round(hd["recall"] * hd["n_true"])
    missed, extra = hd["n_true"] - matched, hd["n_detected"] - matched
    lines = [
        "# UrjaLens validation report",
        "",
        f"Generated from the running API (`scripts/validation_report.py`) on the demo clock **{health['now'][:16].replace('T', ' ')} IST**, "
        f"dataset `{health['dataset']}` ({health['readings_rows']:,} one-minute rows, {health['data_start'][:10]} to {health['data_end'][:10]}). "
        "The digital twin is deterministic, so rerunning the script on the same date gives the same numbers; on another date the 120-day window shifts and figures move slightly.",
        "",
        "Every figure carries one of four provenance labels: **measured** (real meter data), **simulated** (digital twin), **modelled** (annual model) and **assumption** (configuration). This report keeps them apart.",
        "",
        "## Summary",
        "",
        "| Claim | Evidence | Provenance | Result |",
        "| --- | --- | --- | --- |",
        f"| The analytics work on real industrial meter data | UCI Steel Industry Energy Consumption (35,040 readings) | measured | PF {num(rd['power_factor'].get('energy_weighted_pf'), 3)}, peak share {pct(rd['tod'].get('peak_kwh_share'))}, M&V fit CV(RMSE) {pct(uci_mv['cv_rmse'])} (**fails** ASHRAE ≤25%) |",
        f"| Heats are detected from the furnace power signature alone | {hd['n_true']:,} ground-truth heats in the twin | simulated | precision {pct(hd['precision'])}, recall {pct(hd['recall'])}, median kWh error {pct(hd['median_abs_kwh_err_pct'], 2)} |",
        f"| Waste detectives find the injected faults | {det['overall_counts']['total']} labelled events | simulated | {det['overall_counts']['detected']} of {det['overall_counts']['total']} detected |",
        f"| Savings are verified to IPMVP Option C / ASHRAE G14 | {model['n']} baseline days, {m['verified_window']['days']} reporting days | simulated | {pct(verified['avoided_pct'])} avoided, ±{pct(verified['fractional_uncertainty_90'], 0)} at 90% confidence |",
        f"| The MILP scheduler is correct | MILP vs Round-1 dynamic programme | modelled | {'identical cost' if v['scheduler']['milp_equals_dp'] else 'MISMATCH'}, solve {v['scheduler']['production_solve_ms']:.0f} ms |",
        f"| Round-1 numbers are reproducible | annual model port | modelled | {'reproduced exactly' if v['round1_reproduced'] else 'NOT reproduced'}: {lakh(r1['summary']['bill_saved_rs'])}/yr, {pct(r1['summary']['bill_saved_pct'])} |",
        f"| The code is tested | engine + API + bot suites | — | {tests_text} |",
        "",
        "## 1. Real meter data: UCI steel plant (measured)",
        "",
        "DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 (`data/public/uci_steel_industry/`). "
        "It is not a foundry and has no production log, so it tests the meter analytics, not our savings.",
        "",
        "| Check | Result |",
        "| --- | --- |",
        f"| Energy-weighted billing power factor | {num(rd['power_factor'].get('energy_weighted_pf'), 3)} |",
        f"| Share of energy in the 18–22 h evening peak (Indian ToD bands applied) | {pct(rd['tod'].get('peak_kwh_share'))} |",
        f"| Night idle base load | {num(rd['idle_baseload'].get('night_median_kw'), 1)} kW |",
        f"| Load factor | {pct(rd['demand'].get('load_factor'))} |",
        f"| M&V regression features | {', '.join(uci_mv['features'])} |",
        f"| R² / CV(RMSE) / NMBE | {uci_mv['r2']:.3f} / {pct(uci_mv['cv_rmse'])} / {pct(uci_mv['nmbe'])} |",
        f"| ASHRAE Guideline 14 daily limits (CV ≤25%, NMBE ±10%) | {'met' if uci_mv['ashrae']['cv_rmse_ok'] and uci_mv['ashrae']['nmbe_ok'] else '**not met**'} |",
        "",
        "**What the failed fit means.** With only weekday and load-type minutes, a daily model explains "
        f"{pct(uci_mv['r2'], 0)} of the variance; CV(RMSE) of {pct(uci_mv['cv_rmse'])} is outside the ASHRAE limit, so whole-facility savings at this plant could not be verified with these drivers. "
        "A production driver is missing. That is why UrjaLens collects a ten-second heat log (heat number, grade, tonnes) over WhatsApp: tonnes tapped is the driver that makes Option C work in a foundry.",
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
        f"The {missed} missed and {extra} extra detections are boundary cases: two back-to-back heats with no full power-off between them read as one, or a long charging pause reads as two. "
        "A merged heat is flagged on the Heats page (\"Check: possible merged heats\", energy above 1.6× the grade benchmark) and left out of the SEC averages.",
        "",
        "## 3. Waste detectives against injected events (simulated)",
        "",
        "| Injected event | Events | Detected |",
        "| --- | --- | --- |",
        *[f"| {LABELS.get(k, k)} | {c['total']} | {c['detected']} |" for k, c in det["by_type"].items()],
        "",
        "Detection requires the expected detective, the right channel and overlapping time. Every finding is priced in ₹/month at the plant tariff and carries its evidence window.",
        "",
        "## 4. Measurement and verification on the twin (simulated)",
        "",
        "IPMVP Option C, whole facility, daily resolution. Baseline: the 60-day metering-only period. Reporting: the last 30 days, all measures in place, with realistic slippage.",
        "",
        "| Item | Value |",
        "| --- | --- |",
        f"| Model | kWh/day = {model['intercept']:,.0f} + " + " + ".join(f"{c:,.1f} × {f}" for f, c in model["coef"].items()) + " |",
        f"| Baseline days n / effective n (lag-1 autocorrelation {model['rho']:.2f}) | {model['n']} / {model['n_effective']:.1f} |",
        f"| R² / CV(RMSE) / NMBE | {model['r2']:.4f} / {pct(model['cv_rmse'])} / {pct(model['nmbe'])} |",
        f"| ASHRAE G14 daily limits | {'met' if model['ashrae']['cv_rmse_ok'] and model['ashrae']['nmbe_ok'] else 'not met'} |",
        f"| Avoided energy, reporting period | {num(verified['avoided_kwh'])} kWh ({pct(verified['avoided_pct'])} of the adjusted baseline) |",
        f"| Avoided cost at the effective tariff | {lakh(verified['avoided_rs'])} |",
        f"| Fractional savings uncertainty, 90% | ±{pct(verified['fractional_uncertainty_90'], 0)} (ASHRAE 50% rule {'met' if verified['meets_50pct_rule'] else 'not met'}) |",
        "",
        "An optional driver (heats per day) is only admitted if adjusted R² improves, its variance inflation factor is below 10 and no coefficient changes sign. "
        "Heats and tonnes are nearly collinear in a foundry, and admitting both gave a negative kWh per tonne, which an auditor would reject.",
        "",
        "**The twin is cleaner than a real plant.** A daily CV(RMSE) of a few percent is far tighter than a real foundry would show; expect the uncertainty band to widen on site (compare the measured fit in section 1).",
        "",
    ]
    if rec:
        lines += [
            "### Reconciliation with the Round-1 annual model",
            "",
            "| Per 30 days | Annual model (base case) | Verified on the twin |",
            "| --- | --- | --- |",
            f"| Energy saved | {num(rec['modelled_kwh_month'])} kWh | {num(rec['verified_kwh_month'])} kWh ({pct(rec['verified_share'], 0)}) |",
            f"| Energy-measure ₹ | {lakh(rec['energy_measures_rs_month_modelled'])} | {lakh(rec['verified_rs_month'])} |",
            *[f"| {t['measure']} | {lakh(t['rs_month_modelled'])} | Not a kWh saving. Verified from the {t['verified_by'][0].lower() + t['verified_by'][1:]} |" for t in rec["tariff_measures"]],
            "",
            rec["note"],
            "",
        ]
    lines += [
        "## 5. Scheduler (modelled)",
        "",
        f"The heat scheduler is a mixed-integer programme on 15-minute slots (scipy / HiGHS) with mould-readiness, floor-buffer, power-supply and contract-demand constraints. "
        f"On the Round-1 hourly case its optimal cost equals the Round-1 dynamic programme ({'pass' if v['scheduler']['milp_equals_dp'] else 'fail'}). "
        f"For {sched['day']} it moves {sched['result']['heats_moved_out_of_peak']} heats out of the evening peak and saves ₹{sched['result']['saving_rs']:,.0f}/day "
        f"(status `{sched['result']['status']}`, {sched['result']['solve_ms']:.0f} ms).",
        "",
        "## 6. Round-1 reproduction (modelled)",
        "",
        f"`engine/urjalens/annual.py` ports the Round-1 simulation and reproduces its headline exactly: base case {lakh(r1['summary']['bill_saved_rs'])}/yr ({pct(r1['summary']['bill_saved_pct'])}), "
        f"conservative {lakh(r1['conservative']['bill_saved_rs'])}/yr, {num(r1['summary']['kwh_saved'])} kWh and {num(r1['summary']['t_co2_saved'])} t CO₂ a year. A test enforces it.",
        "",
        "## 7. Automated tests",
        "",
    ]
    if tests:
        lines += ["| Suite | Passed | Total | Seconds |", "| --- | --- | --- | --- |",
                  *[f"| {name} | {s['passed']} | {s['total']} | {s['seconds']} |" for name, s in tests.get("suites", {}).items()],
                  "", f"Run at {tests['run_at']} on Python {tests.get('python', '—')} (`python scripts/test_report.py`).", ""]
    else:
        lines += ["Run `python scripts/test_report.py` to record a run.", ""]
    lines += [
        "## 8. Known limitations",
        "",
        "- All foundry operating data is simulated. No Indian plant has run UrjaLens yet; the importer for DISCOM HT load-survey files (`realdata.py`) is ready for the first one.",
        "- The twin is less noisy than a real plant, so its M&V uncertainty is optimistic (section 4).",
        "- A twin heat plus its tap takes a little over an hour, longer than the scheduler's 60-minute slot, so once the scheduler is adopted the twin packs heats earlier and the first heat often starts around 04:30, before the 06:00 shift. On a real site the slot length should come from the measured heat durations.",
        "- The CBAM coverage check reads the CN heading only; it is not a customs classification. The grid emission factor is an approximate CEA value and is configurable.",
        "- WhatsApp copy in Tamil, Hindi, Kannada and Telugu is machine-drafted and awaits native-speaker review (`docs/TRANSLATIONS.md`).",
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
