"""Fill the ``final`` column of the headline-number ledger from a running API.

    python scripts/numbers_ledger.py --base http://127.0.0.1:8990 --ledger NUMBERS.json

Each ledger entry names the API field it comes from (``api_path``). This reads that
field, writes it to ``final`` and records the data revision the API reports. It also
copies the headline values of docs/paired_holds.json and docs/air_leak_study.json.
It stops if any field is missing, so no figure is carried over by hand.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
HEADLINE = {
    "note": "Public headline: the middle estimate. The full-adoption figures are 'if every fix is kept up', never the expected case.",
    "saving": "mc_bill_saved_p50_rs", "saving_range": ["mc_bill_saved_p10_rs", "mc_bill_saved_p90_rs"],
    "share_of_bill": "mc_bill_saved_p50_pct", "payback": "mc_payback_p50_months",
    "payback_range": ["mc_payback_p10_months", "mc_payback_p90_months"],
    "if_every_fix_is_kept_up": ["annual_gross_saving_rs", "annual_payback_full_all_in_months"],
    "half_of_that": ["annual_payback_half_gross_rs", "annual_payback_half_all_in_months"],
}
BANDS = {"tariff_peak_multiplier": "peak", "tariff_night_multiplier": "night"}


def dig(data, path):
    for part in re.findall(r"[^.\[\]]+(?:\[[^\]]+\])?", path):
        name, _, select = part.partition("[")
        data = data[name]
        if select:
            key, value = select.rstrip("]").split("=")
            data = next(row for row in data if str(row[key]) == value)
    return data


def shaped(value, unit, like, percent=False):
    """The unit and rounding the ledger already uses for this entry."""
    if value is None or isinstance(value, str):
        return value
    if unit == "%" and not percent:            # shares in the API, except the peak-share tile
        value = value * 100
    if unit in ("INR", "INR/yr", "INR/month", "INR/30d", "kWh/yr", "kWh", "kWh/30d") and abs(value) >= 10_000:
        return round(value)
    digits = max((len(str(v).partition(".")[2]) for v in like if isinstance(v, float)), default=2)
    return round(value, max(digits, 1)) if not float(value).is_integer() else int(value)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--ledger", required=True)
    a = ap.parse_args()
    ledger_path = Path(a.ledger)
    ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
    headers, cache = {}, {}

    def get(path, method="GET"):
        if path not in cache:
            with urlopen(Request(a.base.rstrip("/") + path, headers=headers, method=method), timeout=200) as r:
                cache[path] = json.loads(r.read())
        return cache[path]

    session = get("/api/demo/session", "POST")
    headers[session["header"]] = session["token"]
    health = get("/api/health")
    for n in ledger["numbers"]:
        if n.get("source"):
            continue
        first = n["api_path"].split(", GET ")[0].removeprefix("GET ")
        url, _, fields = first.partition(" -> ")
        field = fields.split(",")[0].strip()
        data = get(url)
        if n["key"] in BANDS:
            value = next(b[3] if isinstance(b, list) else b["multiplier"] for b in dig(data, field)
                         if (b[0] if isinstance(b, list) else b["band"]) == BANDS[n["key"]])
        elif field.endswith("(count)"):
            value = len(dig(data, field.removesuffix(" (count)")))
        else:
            value = dig(data, field)
        n["final"] = shaped(value, n["unit"], (n["old_value"], n["new_value"]), percent=n["key"] == "peak_share_last7_pct")
        n["changed"] = n["final"] != n["old_value"]
    refresh_definitions(ledger["numbers"], get)
    # Study results: not in the API, read from the files the studies write.
    ledger["numbers"] = [n for n in ledger["numbers"] if not n.get("source")]
    for key, label, unit, source, field, value in studies(get):
        ledger["numbers"].append(dict(key=key, label=label, old_value=None, new_value=None, final=value, unit=unit,
                                      changed=True, definition=label, source=source, api_path=f"{source} -> {field}", form_refs=[]))
    meta = ledger["generated_from"]
    if meta["data_revision"] != health["data_revision"]:
        meta.setdefault("after_task_1_revision", meta["data_revision"])
    meta.update(data_revision=health["data_revision"], readings_rows=health["readings_rows"], clock=health["now"],
                columns={"old_value": "19 Dec original", "new_value": "after counting only fully weighed days", "final": "final: use this one"})
    ledger["headline"] = HEADLINE
    ledger_path.write_text(json.dumps(ledger, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(health["data_revision"], len(ledger["numbers"]), "figures")


def inr(value):
    """1234567 -> 12,34,567."""
    head, tail = str(round(value))[:-3], str(round(value))[-3:]
    return ",".join([*re.findall(r"\d{1,2}(?=(?:\d{2})*$)", head), tail])


def refresh_definitions(numbers, get):
    """Definitions quote the inputs behind a figure. Take those from the same API run as ``final``."""
    mv, impact = get("/api/mv"), get("/api/impact")
    base, rep = (mv["phase_statistics"]["phases"][k] for k in ("baseline", "reporting"))
    model, hold, full = mv["model"], mv["holdout"], impact["tn"]["summary"]
    cal = (mv.get("money") or {}).get("calendar_mix") or {}
    sec = [impact["payback_scenarios"]["inputs"][f"furnace_sec_{k}_kwh_per_t_liquid"] for k in ("baseline", "after")]
    gross = full["bill_saved_rs"]
    kwh = [impact["tn"][k]["annual_kwh"] for k in ("baseline", "urjalens")]
    norm = {f"by_measure_{m['measure']}_kwh_30d": m["normalisation"] for m in mv["by_measure"]}
    sg = get("/api/carbon/passport")
    swaps = [
        (r"\s*\((?:unchanged;|old value|all 7 were)[^()]*\)", ""), (r" Fell because .*", ""),
        (r"\b35 eligible baseline", f"{base['production_days']} eligible baseline"),
        (r"\b17 eligible reporting", f"{rep['production_days']} eligible reporting"), (r"8 excluded", f"{rep['excluded_days']} excluded"),
        (r"415 heats", f"{base['heats']} heats"), (r"206 heats", f"{rep['heats']} heats"),
        (r"\b21 eligible", f"{rep['eligible_days']} eligible"), (r"21-day", f"{rep['eligible_days']}-day"),
        (r"\b44 eligible", f"{model['n']} eligible"), (r"32 pairs", f"{model['lag1_pairs']} pairs"),
        (r"33 train / 11 test", f"{hold['train_days']} train / {hold['test_days']} test"),
        (r"Assumed annual furnace-SEC", "Annual furnace-SEC"), (r"assumed furnace(.SEC)", r"modelled furnace\1"),
        (r"\(stated input assumption, not a measured lid-repair effect\)", "(holding minutes avoided x 100 kW, plus lid time; modelled, not measured)"),
        (r"650 -> 615", f"{sec[0]} -> {sec[1]}"), (r"\(650 unchanged\)", f"({sec[0]} unchanged)"),
        (r"\b35 kWh/t liquid", f"{sec[0] - sec[1]:.1f} kWh/t liquid"), (r"\b650 kWh/t", f"{sec[0]} kWh/t"),
        (r"44,73,615", inr(gross)), (r"22,36,807", inr(gross / 2)),
        (r"53,01,171 - 47,83,533", f"{inr(kwh[0])} - {inr(kwh[1])}"), (r"5,17,638", inr(full["kwh_saved"])),
        (r"1,430 kWh/t", f"{sg['electricity_kwh_per_t']:,.0f} kWh/t"),
    ]
    lead = get("/api/overview")["lead_heat"]
    for n in numbers:
        for field in ("label", "definition"):
            for old, new in swaps:
                n[field] = re.sub(old, new, n[field])
        n["definition"] = norm.get(n["key"], n["definition"])
        if n["key"] == "mv_annual_rs_yr" and cal.get("label"):
            n["label"] = "Twin savings annualised (calendar-weighted)"
            n["definition"] = (
                f"Mean retained production-day and idle-day value weighted by {cal['label']} "
                "(separate extrapolation from the bottom-up annual model)."
            )
        if n["key"] == "lead_heat_sec_kwh_per_t":
            n["definition"] = re.sub(r"^[\d.]+ kWh / [\d.]+ t", f"{lead['kwh']:.0f} kWh / {lead['tonnes']:.3f} t", n["definition"])
        if n["key"] == "actions_risk_24h_rs_month":
            n["definition"] = "Monthly demand-charge risk if the day's highest 15-minute demand recurs."


def studies(get):
    impact = get("/api/impact")
    for m in impact["tn"]["measures"]:
        for what, unit in (("rs", "INR/yr"), ("kwh", "kWh/yr")):
            yield (f"annual_line_{m['key']}_{what}", f"Yearly model, {m['label']}: {'rupees' if what == 'rs' else 'kWh'} saved", unit,
                   "GET /api/impact", f"tn.measures[key={m['key']}].{what}_saved", round(m[f"{what}_saved"]))
    mc = impact["monte_carlo"]
    pay = mc["payback_months_all_capex"]
    for key, label, unit, field, value in (
            ("mc_bill_saved_p50_pct", "Middle estimate as a share of the electricity bill", "%", "bill_saved_pct.p50", mc["bill_saved_pct"]["p50"] * 100),
            ("mc_payback_p10_months", "Monte Carlo all-in payback P10", "months", "payback_months_all_capex.p10", pay["p10"]),
            ("mc_payback_p90_months", "Monte Carlo all-in payback P90", "months", "payback_months_all_capex.p90", pay["p90"])):
        yield key, label, unit, "GET /api/impact", f"monte_carlo.{field}", round(value, 2)
    yield ("annual_largest_line", "Largest line of the yearly model", "", "GET /api/impact", "largest_measure.label", impact["largest_measure"]["label"])
    for name, field in (("furnace_sec_baseline", "furnace_sec_baseline_kwh_per_t_liquid"), ("furnace_sec_after", "furnace_sec_after_kwh_per_t_liquid")):
        yield (name + "_kwh_per_t_liquid", "Yearly model furnace kWh per liquid tonne, " + ("before" if "base" in name else "after"),
               "kWh/t liquid", "GET /api/impact", "payback_scenarios.inputs." + field, impact["payback_scenarios"]["inputs"][field])
    lead = get("/api/overview")["lead_heat"]
    yield ("lead_heat_excess_kwh", "Holding energy above practice on the lead heat", "kWh", "GET /api/overview", "lead_heat.excess_kwh", round(lead["excess_kwh"], 1))
    mv_money = get("/api/mv").get("money") or {}
    if mv_money.get("production_only"):
        yield ("mv_avoided_pct_production_only", "Avoided electricity share on retained production days only", "%",
               "GET /api/mv", "money.production_only.avoided_pct", round(mv_money["production_only"]["avoided_pct"] * 100, 2))
    if mv_money.get("unweighted_annual_rs_yr") is not None:
        yield ("mv_unweighted_annual_rs_yr", "Twin savings annualised (unweighted 16-day sample)", "INR/yr",
               "GET /api/mv", "money.unweighted_annual_rs_yr", round(mv_money["unweighted_annual_rs_yr"]))
    yield from study_files()


def study_files():
    def doc(name):
        return json.loads((ROOT / "docs" / name).read_text(encoding="utf-8"))
    peak = doc("peak_holdout_2.json")["summary"]
    src = "docs/peak_holdout_2.json"
    for key, label, field in (("asked_when_avoidable", "Avoidable peak-melting days on which the question was asked", "asked_when_avoidable"),
                              ("asked_no_peak", "Days without peak melting on which it asked", "asked_no_peak"),
                              ("answer_no", "Questions whose honest answer was no", "answer_no")):
        yield f"peak2_{key}_k", label, "days", src, f"summary.{field}.k", peak[field]["k"]
        yield f"peak2_{key}_n", label + " (out of)", "days", src, f"summary.{field}.n", peak[field]["n"]
    holds, air = doc("paired_holds.json"), doc("air_leak_study.json")
    for key, label, unit, field in HOLDS:
        yield key, label, unit, "docs/paired_holds.json", field, dig(holds, field)
    for key, label, unit, field in AIR:
        yield key, label, unit, "docs/air_leak_study.json", field, dig(air, field)


S60 = "summary[durationMin=60]"
HOLDS: tuple = (
    ("holds_guided_kwh", "Guided lab example, kWh saved by waiting", "kWh", "guided.delta"),
    ("holds_guided_rs", "Guided lab example, rupees saved by waiting", "INR", "guided.rs"),
    ("holds_guided_flat_rs", "Guided lab example, rupees from energy alone", "INR", "guided.parts.flatRs"),
    ("holds_guided_timing_rs", "Guided lab example, rupees from tariff timing", "INR", "guided.parts.timingRs"),
    ("holds_60min_pairs", "Paired runs with a 60-minute delay", "pairs", f"{S60}.n"),
    ("holds_60min_advised", "60-minute pairs where a wait was advised", "pairs", f"{S60}.advised"),
    ("holds_60min_advised_lower_kwh", "Advised 60-minute pairs that used less energy", "pairs", f"{S60}.advisedLowerKwh"),
    ("holds_60min_advised_pass", "Advised 60-minute pairs that passed every check", "pairs", f"{S60}.advisedPass"),
    ("holds_60min_advised_median_kwh", "Median kWh saved when advised, 60 minutes", "kWh", f"{S60}.advisedMedianKwh"),
    ("holds_60min_advised_median_rs", "Median rupees saved when advised, 60 minutes", "INR", f"{S60}.advisedMedianRs"),
)
L20, L22 = "dev_supervisor.locked_eval", "holdout.models.locked_rolling"
AIR: tuple = (
    ("air_2020_leaks_found", "Leaks found in the 2020 data the rule was built on", "leaks", f"{L20}.detected_count"),
    ("air_2020_leaks_total", "Leaks in the 2020 data", "leaks", f"{L20}.failure_count"),
    ("air_2020_unexplained_alarms", "Unexplained alarms, 2020", "alarms", f"{L20}.false_alarm_episodes"),
    ("air_2022_leaks_found", "Leaks found in the unseen 2022 data", "leaks", f"{L22}.air_leak_detected"),
    ("air_2022_leaks_total", "Leaks in the unseen 2022 data", "leaks", f"{L22}.air_leak_total"),
    ("air_2022_unexplained_alarms", "Unexplained alarms, 2022", "alarms", f"{L22}.false_alarm_episodes"),
)

if __name__ == "__main__":
    main()
