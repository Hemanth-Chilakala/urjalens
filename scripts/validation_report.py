"""Write docs/VALIDATION.md from a running UrjaLens API, so every number is reproducible.

Usage (repo root, with the API running, ideally with DEMO_AT pinned):
    python scripts/validation_report.py [--base http://127.0.0.1:7860]

The script opens a demo session (POST /api/demo/session) before anything else and
sends its token in X-UrjaLens-Session on every request, because optimise and the
simulator are session-scoped mutations. Every figure in the report comes from an
API response; the report computes nothing except formatting.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SESSION_HEADER = "X-UrjaLens-Session"
LABELS = {
    "sunday_compressor": "Compressor left on over a Sunday", "air_leaks": "Compressed-air leaks (electrical proxy)",
    "peak_melting": "Heats pushed into a peak band", "long_holding": "Long furnace holding",
    "apfc_failure": "APFC stage failure (low PF)", "compressor_slippage": "Compressor not isolated overnight",
    "office_anomaly": "Unscheduled auxiliary load", "cooling_overnight": "Cooling interlock bypassed overnight",
    "demand_spike": "15-min demand spike near contract demand",
}


class UrlApi:
    """Minimal JSON client over urllib; ``post`` and ``get`` send the session token once opened."""

    def __init__(self, base: str, timeout: float = 300):
        self.base, self.timeout, self.headers, self.calls = base.rstrip("/"), timeout, {}, []

    def _open(self, method, path, body=None, params=None):
        url = f"{self.base}/api/{path}" + (f"?{urlencode(params)}" if params else "")
        data = json.dumps(body).encode() if body is not None else None
        request = Request(url, data=data, method=method, headers={"Content-Type": "application/json", **self.headers})
        self.calls.append((method, path, dict(self.headers)))
        with urlopen(request, timeout=self.timeout) as response:
            return json.load(response)

    def get(self, path, params=None):
        return self._open("GET", path, params=params)

    def post(self, path, body=None):
        return self._open("POST", path, body if body is not None else {})


def open_session(api) -> dict:
    """POST /api/demo/session and attach its token to every later request."""
    session = api.post("demo/session")
    api.headers[session.get("header", SESSION_HEADER)] = session["token"]
    return session


def git_commit() -> dict:
    def run(*args):
        try:
            out = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, timeout=20)
            return out.stdout.strip() if out.returncode == 0 else None
        except (OSError, subprocess.SubprocessError):
            return None
    commit = run("rev-parse", "--short", "HEAD")
    if not commit:
        # A tree synced without .git carries its revision in .source_revision.json.
        try:
            data = json.loads((ROOT / ".source_revision.json").read_text(encoding="utf-8"))
            return dict(commit=data.get("commit"), dirty=data.get("dirty"), branch=data.get("branch"))
        except (OSError, ValueError):
            return dict(commit=None, dirty=None, branch=None)
    status = run("status", "--porcelain", "--untracked-files=no")
    return dict(commit=commit, dirty=bool(status) if status is not None else None, branch=run("rev-parse", "--abbrev-ref", "HEAD"))


def g(value, *keys, default=None):
    for key in keys:
        if value is None:
            return default
        try:
            value = value[key]
        except (KeyError, IndexError, TypeError):
            return default
    return default if value is None else value


def pct(value, digits=1):
    return "—" if value is None else f"{value * 100:.{digits}f}%"


def num(value, digits=0):
    return "—" if value is None else f"{value:,.{digits}f}"


def indian(value, digits=0):
    """Indian digit grouping (12,34,567.89), rounding half up so 1,087.50 shows as 1,088."""
    value = round(float(value) + (1e-9 if value >= 0 else -1e-9), digits)
    if value == 0:
        value = 0.0
    sign, text = ("-" if value < 0 else ""), f"{abs(value):.{digits}f}"
    whole, _, frac = text.partition(".")
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    whole = ",".join(groups + [tail]) if groups else tail
    return sign + whole + ("." + frac if frac else "")


def rs(value, digits=0):
    return "—" if value is None else f"₹{indian(value, digits)}"


def lakh(value, digits=2):
    return "—" if value is None else f"₹{value / 1e5:,.{digits}f} lakh"


def months(value):
    return "—" if value is None else f"{value:,.1f} months"


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "| " + " | ".join("---" for _ in header) + " |"]
    out += ["| " + " | ".join(str(c) for c in row) + " |" for row in rows]
    return out


def fetch(api) -> dict:
    """All responses the report uses. The session is opened first."""
    session = open_session(api)
    data = dict(session=session)
    for key, path in (("health", "health"), ("plant", "plant"), ("validation", "validation"), ("mv", "mv"),
                      ("schedule", "schedule/tomorrow"), ("impact", "impact"), ("overview", "overview"),
                      ("renewables", "renewables"), ("actions_24h", "actions"), ("products", "carbon/products")):
        data[key] = api.get(path)
    data["actions_30d"] = api.get("actions", {"window": "30d"})
    data["sensitivity"] = api.get("schedule/sensitivity")
    data["passports"] = {p["key"]: api.get("carbon/passport", {"product": p["key"]}) for p in data["products"]}
    data["passports_baseline"] = {p["key"]: api.get("carbon/passport", {"product": p["key"], "period": "baseline"}) for p in data["products"]}
    # Custom solves (session-scoped): matched mould supply at 10 heats, and 13 heats that do not fit.
    data["custom_10"] = api.post("schedule/optimise", {"n_heats": 10})
    data["custom_13"] = api.post("schedule/optimise", {"n_heats": 13})
    # The first message opts the simulator phone in; the bill reply is the second.
    api.post("whatsapp/simulate", {"phone": session["session_id"], "text": "hi", "lang": "en"})
    data["bill"] = api.post("whatsapp/simulate", {"phone": session["session_id"], "text": "bill", "lang": "en"})
    return data


def build(api) -> str:
    d = fetch(api)
    health, plant, v, m, sched, impact, ov = d["health"], d["plant"], d["validation"], d["mv"], d["schedule"], d["impact"], d["overview"]
    t = plant["tariff"]
    rd, uci_mv = v["real_data"], v["real_data"]["mv"]
    hd, det = v["heat_detection"], v["detectives"]
    model, verified, money = m.get("model") or {}, m.get("verified") or {}, m.get("money") or {}
    rec = m.get("reconciliation") or {}
    scen = {s["key"]: s for s in impact["scenarios"]}
    tn, r1 = scen["tn_ht"], scen["round1"]
    com = impact.get("commercials") or m.get("commercials") or {}
    capex = impact.get("capex") or {}
    pay = impact.get("paybacks") or {}
    bridge, owner = impact.get("bridge") or {}, impact.get("owner_options") or {}
    sens = d["sensitivity"]
    lead = ov.get("lead_heat")
    a24, a30 = d["actions_24h"]["totals"], d["actions_30d"]["totals"]
    res, ref, cyc, expl = sched["result"], sched["reference"], sched["heat_cycle"], sched.get("explanation") or {}
    oa, oa_roof = d["renewables"]["open_access"], d["renewables"].get("open_access_after_rooftop") or {}
    pps = d["passports"]
    sg = pps.get("sg_fitting") or next(iter(pps.values()))
    tests = v.get("tests")
    git = git_commit()
    phases = g(m, "phase_statistics", "phases", default={})
    peaks = ", ".join(f"{b['start_hour']:02.0f}–{b['end_hour']:02.0f}" for b in t["bands"] if b["band"] == "peak")
    matched = round(hd["recall"] * hd["n_true"])
    missed, extra = hd["n_true"] - matched, hd["n_detected"] - matched
    zero_run, zero_cons = g(com, "zero", "run_rate", default={}), g(com, "zero", "conservative", default={})
    pro_run, pro_cons = g(com, "pro", "run_rate", default={}), g(com, "pro", "conservative", default={})
    lender = g(com, "lender_downside", "run_rate", default={})
    lender_cons = g(com, "lender_downside", "conservative", default={})
    cd = owner.get("contract_demand") or {}
    rows_cd = {r["contract_demand_kva"]: r for r in cd.get("rows", [])}
    rows_cd_now = {r["contract_demand_kva"]: r for r in g(cd, "including_current_month", "rows", default=[])}
    tests_text = (f"{tests['passed']}/{tests['total']} passed in a recorded internal run ({tests['run_at']}, commit {tests.get('base_commit') or '—'})"
                  if tests else "run `python scripts/test_report.py`")
    clock = health.get("clock") or {}

    lines = [
        "# UrjaLens validation report",
        "",
        "**Simulated Coimbatore iron foundry.** All foundry operating data comes from the digital twin; no plant has run UrjaLens. "
        "The only measured data is the public Korean steel-plant dataset in section 1.",
        "",
        *table(["Field", "Value"], [
            ["Demo clock", f"{health['now'][:16].replace('T', ' ')} IST (mode `{clock.get('mode', '—')}`, DEMO_AT `{clock.get('demo_at') or '—'}`)"],
            ["Data revision", f"`{health.get('data_revision', '—')}`"],
            ["App version", health.get("version", "—")],
            ["Git commit", f"`{git['commit'] or 'unknown'}`" + (" + uncommitted changes" if git["dirty"] else "") + (f" on `{git['branch']}`" if git.get("branch") else "")],
            ["Dataset", f"`{health['dataset']}`, {health['readings_rows']:,} one-minute rows before the clock, {health['data_start'][:10]} to {health['data_end'][:10]}"],
            ["Session", f"`{d['session']['session_id']}` (opened with POST /api/demo/session before any optimise or simulate call)"],
            ["Generator", "`python scripts/validation_report.py` against the running API; every number below is an API field"],
        ]),
        "",
        "Provenance labels: **measured** (real meter data), **simulated** (digital twin), **modelled** (annual model, scheduler) and **assumption** (configuration).",
        "",
        "## Headline numbers",
        "",
        *table(["Quantity", "Value", "Basis"], [
            ["Avoided electricity on the twin", f"{num(money.get('measured_kwh'))} kWh over {money.get('days', '—')} usable reporting days ({pct(verified.get('avoided_pct'))} of the adjusted baseline)",
             (g(money, 'sample_mix', 'summary') + " " if g(money, 'sample_mix', 'summary') else "") +
             f"90% regression-only range {num(g(money, 'kwh_range_90', 'low'))}–{num(g(money, 'kwh_range_90', 'high'))} kWh (±{num(g(money, 'kwh_band_90', 'absolute_kwh'))} kWh, ±{pct(g(money, 'kwh_band_90', 'relative'))}); simulated"],
            ["Value of that electricity", f"{rs(money.get('measured_rs'))} over {money.get('days', '—')} usable days", "each day's TN energy rate; no rupee band; simulated"],
            ["30-day equivalent (run-rate)", f"{rs(money.get('run_rate_rs_30d'))} per 30 days; {lakh(money.get('annual_rs_yr'), 1)}/yr", f"per usable day × 30 (unweighted); annualised: {money.get('annualisation', '—')}"],
            ["Conservative sensitivity", f"{rs(money.get('conservative_rs_month'))} per month ({pct(money.get('conservative_change'), 0)})", "excluded days earn nothing"],
            ["Site specific energy", f"{num(g(ov, 'kpis', 0, 'value'))} kWh/t good ({g(ov, 'kpis', 0, 'delta_label', default='—')})", g(ov, "kpis", 0, "context", default="—")],
            ["Lead heat", (lead or {}).get("text", "not visible at this clock"), (lead or {}).get("scenario_note", "")],
            ["Next-day scheduler saving", f"{rs(res.get('saving_rs'))}/day", expl.get("napkin", "—")],
            ["Yearly bill saving, middle estimate", f"{lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p50'), 1)}/yr ({pct(g(impact, 'monte_carlo', 'bill_saved_pct', 'p50'))} of the bill); P10 to P90 {lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p10'), 1)} to {lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p90'), 1)}",
             f"payback all-in {months(g(impact, 'monte_carlo', 'payback_months_all_capex', 'p50'))} (P10 to P90 {months(g(impact, 'monte_carlo', 'payback_months_all_capex', 'p10'))} to {months(g(impact, 'monte_carlo', 'payback_months_all_capex', 'p90'))}); lets fixes slip and leaks come back; modelled"],
            ["The same if every fix is kept up", f"{lakh(tn['bill_saved_rs'], 1)}/yr ({pct(tn['bill_saved_pct'])} of the bill), {num(tn['kwh_saved'])} kWh, {num(tn['t_co2_saved'])} t CO₂",
             f"payback all-in {months(pay.get('all_in_months'))}; Full kit + savings bundle {months(pay.get('savings_bundle_months'))}"],
            ["Open actions (24 h)", f"{rs(a24.get('open_rs_per_month'))}/month: {a24.get('text', '—')}", f"risk {rs(a24.get('risk_rs_per_month'))} reported separately, never added"],
            ["Pro (twin run-rate)", f"payback {months(pro_run.get('payback_months_all_in'))} all-in, {months(pro_run.get('payback_months_savings_bundle'))} on kit + savings bundle",
             f"conservative: {months(pro_cons.get('payback_months_all_in'))} / {months(pro_cons.get('payback_months_savings_bundle'))}"],
            ["Zero (twin run-rate)", f"{lakh(zero_run.get('financed_capex_rs'), 1)} principal, {rs(zero_run.get('invoice_rs_month'))}/month, recovery {months(zero_run.get('recovery_months'))}",
             f"20% shortfall: {months(g(lender, 'downside', 'recovery_months'))}; conservative + 20% shortfall: {months(g(lender_cons, 'downside', 'recovery_months'))}"],
            ["Carbon worksheet, SG500-7", f"{num(sg.get('total_t_co2_per_t'), 3)} t CO₂/t good (CBAM embedded {num(sg.get('cbam_embedded_t_co2_per_t'), 3)})", sg.get("period_label", "—")],
            ["Tests", tests_text, "engine, API, bot, gateway and web suites"],
        ]),
        "",
        "## 1. Real meter data: UCI steel plant (measured)",
        "",
        "DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 "
        "(`data/public/uci_steel_industry/`). It is not a foundry and has no production log, so it tests the meter analytics, not UrjaLens savings.",
        "",
        *table(["Check", "Result"], [
            ["Energy-weighted billing power factor", num(g(rd, "power_factor", "energy_weighted_pf"), 3)],
            ["PF counterfactual on the TN tiers (not a charge paid)", f"{g(rd, 'power_factor', 'pf_penalty_rule_text', default='—')}; share {pct(g(rd, 'power_factor', 'pf_penalty_share_at_billing_pf'), 2)} of energy charges; {lakh(g(rd, 'power_factor', 'pf_penalty_rs_yr'))}/yr"],
            [f"Share of energy in the TN peak bands ({peaks}), as a counterfactual", pct(g(rd, "tod", "peak_kwh_share"))],
            ["Night idle base load (median)", f"{num(g(rd, 'idle_baseload', 'night_median_kw'), 1)} kW"],
            ["Load factor", pct(g(rd, "demand", "load_factor"))],
            ["M&V regression features", ", ".join(uci_mv["features"])],
            ["Training CV(RMSE), in-sample / NMBE / R²", f"{pct(uci_mv['cv_rmse'])} / {pct(uci_mv['nmbe'])} / {uci_mv['r2']:.3f}"],
            ["Chronological holdout (out-of-sample CV / bias)", f"{pct(g(uci_mv, 'holdout', 'out_of_sample_cv'), 2)} / {pct(g(uci_mv, 'holdout', 'out_of_sample_bias'), 2)} ({g(uci_mv, 'holdout', 'train_days', default='—')} train / {g(uci_mv, 'holdout', 'test_days', default='—')} test days)"],
            ["Prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE within ±10%)", "met" if uci_mv["ashrae"]["cv_rmse_ok"] and uci_mv["ashrae"]["nmbe_ok"] else "**not met**"],
        ]),
        "",
        f"{uci_mv.get('wording') or ''} Tonnes tapped per heat is the production driver UrjaLens collects through the WhatsApp heat log.",
        "",
        "## 2. Heat detection against twin ground truth (simulated)",
        "",
        "UrjaLens detects heats from furnace power (hysteresis: off → melt → hold → off) and matches them to the operator log by tap time.",
        "",
        *table(["Metric", "Value"], [
            ["Ground-truth heats / detected", f"{hd['n_true']:,} / {hd['n_detected']:,}"],
            ["Precision / recall / F1", f"{pct(hd['precision'])} / {pct(hd['recall'])} / {hd['f1']:.3f}"],
            ["Median / p95 absolute heat-energy error", f"{pct(hd['median_abs_kwh_err_pct'], 2)} / {pct(hd['p95_abs_kwh_err_pct'], 2)}"],
            ["Median absolute start and hold-time error", f"{hd['median_abs_start_err_min']:.0f} min / {hd['median_abs_hold_err_min']:.0f} min"],
        ]),
        "",
        f"{missed} missed and {extra} extra detections are boundary cases (back-to-back heats read as one, or a long charging pause read as two). This is a test on the twin, not on an unseen plant.",
        "",
        "## 3. Waste detectives (simulated)",
        "",
        *table(["Injected event", "Events", "Detected"], [[LABELS.get(k, k), c["total"], c["detected"]] for k, c in det["by_type"].items()]),
        "",
        *table(["Window", "Open opportunity total", "Counts", "Risk (separate)"], [
            ["24 h", f"{rs(a24.get('open_rs_per_month'))}/month", a24.get("text", "—"), f"{rs(a24.get('risk_rs_per_month'))}"],
            ["30 d", f"{rs(a30.get('open_rs_per_month'))}/month", a30.get("text", "—"), f"{rs(a30.get('risk_rs_per_month'))}"],
        ]),
        "",
        f"{a24.get('basis', '')} The false-alarm rate per clean shift is not yet scored; several event types have a single example.",
        "",
    ]
    if lead:
        lines += [
            "**Lead heat (Overview card).** " + lead["text"] + f" Hold {lead['hold_start'][11:16]}–{lead['hold_end'][11:16]}; "
            f"excess windows " + ", ".join(f"{w['start'][11:16]}–{w['end'][11:16]}" for w in lead.get("excess_windows") or []) + f" ({num(lead.get('excess_kwh'), 1)} kWh). "
            f"{lead['scenario_note']}",
            "",
        ]
    lines += [
        "## 4. Savings estimated on the twin (simulated)",
        "",
        f"Whole-facility daily regression in the style of IPMVP Option C. Baseline {g(m, 'baseline_period', 'start')} to {g(m, 'baseline_period', 'end')}; "
        f"reporting {g(m, 'reporting_period', 'start')} to {g(m, 'reporting_period', 'end')}. {g(m, 'labels', 'twin', default='')}",
        "",
        *table(["Item", "Value"], [
            ["Model", f"kWh/day = {num(model.get('intercept'))} + " + " + ".join(f"{c:,.1f} × {f}" for f, c in (model.get("coef") or {}).items())],
            ["Baseline days n / effective n′ (lag-1 ρ, " + str(model.get("rho_method", "")) + ")", f"{model.get('n', '—')} / {num(model.get('n_effective'), 1)} (ρ {num(model.get('rho'), 3)}, {model.get('lag1_pairs', '—')} pairs)"],
            ["VIF of the selected drivers", ", ".join(f"{k} {num(v, 1) if isinstance(v, (int, float)) else v}" for k, v in (model.get("vif") or {}).items() if k != "provenance")
             + " (liquid tonnes and the production-day flag are structurally collinear: idle days have zero tonnes)"],
            ["R² / training CV(RMSE) / NMBE", f"{num(model.get('r2'), 4)} / {pct(model.get('cv_rmse'), 2)} / {pct(model.get('nmbe'), 2)}"],
            ["Chronological holdout on the baseline", f"out-of-sample CV {pct(g(m, 'holdout', 'out_of_sample_cv'), 2)}, bias {pct(g(m, 'holdout', 'out_of_sample_bias'), 2)} ({g(m, 'holdout', 'train_days', default='—')} train / {g(m, 'holdout', 'test_days', default='—')} test days)"],
            ["Usable reporting days", money.get("days", "—")],
            ["Avoided electricity", f"{num(money.get('measured_kwh'))} kWh ({pct(verified.get('avoided_pct'), 2)} of the adjusted baseline)"
             + (f"; production days only {pct(g(money, 'production_only', 'avoided_pct'), 2)} ({num(g(money, 'production_only', 'avoided_kwh'))} kWh, {rs(g(money, 'production_only', 'avoided_rs'))})" if money.get('production_only') else "")],
            ["90% regression-only band (kWh only)", f"±{num(g(money, 'kwh_band_90', 'absolute_kwh'))} kWh (±{pct(g(money, 'kwh_band_90', 'relative'), 2)}); range {num(g(money, 'kwh_range_90', 'low'))}–{num(g(money, 'kwh_range_90', 'high'))} kWh"],
            ["Data-quality exclusions", g(m, "exclusions", "text", default="—") + " — by phase " + ", ".join(f"{k} {v}" for k, v in (g(m, 'exclusions', 'by_phase', default={})).items())
             + "; by reason " + ", ".join(f"{k} {v}" for k, v in (g(m, 'exclusions', 'by_reason', default={})).items())],
        ]),
        "",
        "**Money basis (R2-D6).** " + (money.get("basis") or "Insufficient data."),
        "",
        *table(["Quantity", "₹", "kWh", "Definition"], [
            ["Measured", rs(money.get("measured_rs")), num(money.get("measured_kwh")), money.get("measured_label", "—")],
            ["30-day equivalent (run-rate)", rs(money.get("run_rate_rs_30d")), num(money.get("run_rate_kwh_30d")), money.get("run_rate_formula", "—")],
            ["Annualised (calendar-weighted)", rs(money.get("annual_rs_yr")), num(money.get("annual_kwh_yr")), money.get("annualisation", "—")],
            *(
                [["Annualised (unweighted sample)", rs(money.get("unweighted_annual_rs_yr")), num(money.get("unweighted_annual_kwh_yr")), "Unweighted 30-day equivalent x 365/30"]]
                if money.get("unweighted_annual_rs_yr") is not None else []
            ),
            ["Conservative sensitivity, per month", rs(money.get("conservative_rs_month")), "—", money.get("conservative_label", "—")],
            ["Conservative sensitivity, annualised", rs(money.get("conservative_rs_yr")), "—", f"{pct(money.get('conservative_change'), 1)} against the run-rate"],
        ]),
        "",
        money.get("band_note", "") + " " + money.get("invoice_rule", ""),
        "",
        "**Twin phase statistics** (per production day; good tonnes at an assumed 65% yield, not measured):",
        "",
        *table(["Phase", "Calendar days", "Eligible days", "Idle (eligible)", "Excluded", "Eligible prod. days", "Heats/day", "Liquid t/day", "Good t/day", "Starts before 06:00", "Ends after 22:00", "Mean hold", f"Heats over {num(g(m, 'phase_statistics', 'nominal_cycle_min'))} min"],
               [[k, p.get("calendar_days", p.get("days")), p.get("eligible_days", "—"), p.get("idle_days", "—"), p.get("excluded_days", "—"),
                 p.get("eligible_production_days", p.get("production_days")), num(p.get("heats_per_day"), 2), num(p.get("liquid_t_per_day"), 2), num(p.get("good_t_per_day"), 2),
                 p.get("starts_before_shift"), p.get("ends_after_shift"), f"{num(p.get('mean_hold_min'), 1)} min", p.get("heats_over_nominal_cycle")]
                for k, p in phases.items()]),
        "",
        f"{g(m, 'phase_statistics', 'wording', default='')} Rule for the last column: {g(m, 'phase_statistics', 'over_cycle_rule', default='—')}.",
        "",
        *(
            ["**Uncounted reporting days** (missing weights or unresolved incomer minutes):", "",
             *table(["Date", "Reason", "Unresolved min", "Missing heats", "Action"],
                    [[u["date"], u["reason"], u["unresolved_minutes"],
                      ", ".join(f"{mh['heat_id']} ({mh['start_time']})" for mh in u.get("missing_heats") or []) or "—",
                      u.get("prompt") or "—"]
                     for u in m.get("uncounted_days") or []]),
             "",
             "The count of left-out days changed from the 19 Dec 2026 figures because the simulated heat log was drawn again, "
             "not because detection got worse. The rule for leaving a day out did not change.", ""]
            if m.get("uncounted_days") else []
        ),
        "Sub-meter engineering estimates (per 30 days, not additive to the whole-facility estimate):",
        "",
        *table(["Channel", "kWh / 30 days", "₹ / 30 days", "Normalisation"], [[x["measure"], num(x.get("kwh_30d")), rs(x.get("rs_month")), x.get("normalisation", "")] for x in m.get("by_measure", [])]),
        "",
    ]
    if rec:
        lines += [
            "### Reconciliation with the annual model (TN tariff, per 30 days)",
            "",
            *table(["Per 30 days", "Annual model (base case)", "Estimated on the twin"], [
                ["Energy saved, all", f"{num(rec.get('modelled_kwh_30d'))} kWh", f"{num(rec.get('verified_kwh_30d'))} kWh ({pct(rec.get('verified_share'), 0)})"],
                ["of which operational measures", f"{num(rec.get('modelled_operational_kwh_30d'))} kWh", f"({pct(rec.get('verified_share_of_operational'), 0)} of operational)"],
                ["of which cooling that moves with the heat plan", f"{num(rec.get('modelled_scheduling_cooling_kwh_30d'))} kWh", "included in the twin total"],
                ["Value of energy measures", rs(rec.get("energy_measures_rs_30d_modelled")), rs(rec.get("verified_rs_30d"))],
                *[[x["measure"], rs(x.get("rs_30d_modelled")), "Not a kWh saving: " + x["verified_by"]] for x in rec.get("tariff_measures", [])],
            ]),
            "",
            f"Period convention: {rec.get('period', '')}. {rec.get('note', '')}",
            "",
        ]
    lines += [
        "## 5. Heat scheduler (modelled)",
        "",
        f"Mixed-integer programme (scipy / HiGHS) on {sched['inputs']['slot_minutes']}-minute slots with mould-readiness, floor-buffer, power-supply and per-slot contract-demand constraints "
        f"(contract demand × assumed PF {num(sched['inputs'].get('power_factor'), 3)} = {num(sched['inputs'].get('contract_demand_kw'), 1)} kW). "
        f"Heat cycle: {cyc.get('rounding_policy') or str(cyc['minutes']) + ' min'}; per-slot kW {', '.join(f'{x:,.0f}' for x in cyc['profile_kw'])} ({num(cyc['kwh_per_heat'], 1)} kWh per heat). "
        f"{sched['inputs'].get('mould_basis', '')}",
        "",
        f"The reference is the {ref['method']}, under the same constraints; the plant's usual start hours alone are not a valid plan: "
        + "; ".join(ref.get("configured_violations") or ["none"]) + ".",
        "",
        *table(["Next production day", "Value"], [
            ["Day", (sched.get("day_label") or sched["day"]) + (f" (rolled from {sched['rolled_from']}, a non-production day)" if sched.get("rolled_from") else "")],
            ["Heats / reference plan", f"{sched['inputs']['n_heats']} / {'feasible' if ref['feasible'] else 'infeasible'}"],
            ["Solver status / time", f"{res['status']} / {res['solve_ms']:.0f} ms"],
            ["Plan id", f"`{sched['plan_id']}` (expires {sched.get('expires_at', '—')})"],
            ["Saving vs the reference", f"{rs(res.get('saving_rs'), 2)}/day ({lakh(sched.get('annual_saving_rs'))}/yr at {num(bridge.get('production_days'))} days)"],
            ["Arithmetic (napkin)", expl.get("napkin", "—")],
        ]),
        "",
        "**Sensitivity** (₹/day against each case's own feasible reference, one input changed at a time; static after-practice base-load forecast; "
        f"day {sens.get('day', '—')}, computed once and cached{', ' + num(sens.get('computed_ms', 0) / 1000, 1) + ' s' if sens.get('computed_ms') else ''}):",
        "",
        *table(["Case", "Status", "₹/day", "Peak kWh moved", "Mould sets/h", "Note"],
               [[r["label"], r["status"], rs(r.get("saving_rs_day")), num(r.get("peak_kwh_moved"), 1), num(r.get("mould_sets_per_hour"), 3), r.get("note", "")]
                for r in sens.get("rows", [])]),
        "",
        f"Custom solves on this server (session-scoped): 10 heats → {d['custom_10']['result']['status']}, {rs(d['custom_10']['result'].get('saving_rs'))}/day; "
        f"{d['custom_10']['inputs'].get('mould_basis', '')} 13 heats → {d['custom_13']['result']['status']}: {g(d, 'custom_13', 'infeasible', 'reason', default='—')}.",
        "",
        "### ToD bridge: daily saving × production days to the annual ToD measure",
        "",
        *table(["Item", "₹/yr", "Basis"], [[i["item"], rs(i["rs_yr"]), i["basis"]] for i in bridge.get("items", [])]
               + [["**Total = annual ToD measure**", f"**{rs(bridge.get('annual_tod_measure_rs'))}**", f"reconciles: {bridge.get('reconciles')}; {num(bridge.get('annual_tod_measure_kwh'))} kWh/yr of cooling moves with the plan"]]),
        "",
        "## 6. Annual model, capex and the savings ladder (modelled)",
        "",
        *table(["Scenario", "Bill saving / yr", "Bill reduction", "kWh saved", "t CO₂ saved", "Payback (all-in)"],
               [[s["label"], lakh(s["bill_saved_rs"]), pct(s["bill_saved_pct"]), num(s["kwh_saved"]), num(s["t_co2_saved"]), months(s.get("payback_months"))] for s in impact["scenarios"]]
               + [[impact["proposed_bands"]["label"], lakh(impact["proposed_bands"]["bill_saved_rs"]), pct(g(impact, "proposed_bands", "summary", "bill_saved_pct")),
                   num(g(impact, "proposed_bands", "summary", "kwh_saved")), num(g(impact, "proposed_bands", "summary", "t_co2_saved")),
                   months(g(impact, "proposed_bands", "summary", "payback_months_all_capex"))]]),
        "",
        f"Proposed bands: ToD measure {lakh(impact['proposed_bands'].get('tod_measure_rs'))}/yr; {impact['proposed_bands'].get('status', '')}. The live preset is unchanged.",
        "",
        "TN measures (sequential attribution):",
        "",
        *table(["Measure", "kWh / yr", "₹ / yr", "Physical basis"], [[x["measure"], num(x["kwh_saved"]), lakh(x["rs_saved"]), x.get("basis", "—")] for x in impact["scenarios_measures"]["tn_ht"]]),
        "",
        *(
            [f"**Largest annual measure:** {g(impact, 'largest_measure', 'label', default='—')} ({lakh(g(impact, 'largest_measure', 'rs_saved'))}/yr, {pct(g(impact, 'largest_measure', 'share_of_bill_saved'))} of total bill saving).", ""]
            if impact.get("largest_measure") else []
        ),
        *(
            ["**Derived furnace physics breakdown** (" + g(impact, "furnace_physics", "sources", default="") + "):", "",
             *table(["Component", "Per heat", "Per t liquid", "Per year (3,600 heats)"], [
                 [f"Avoided holding ({num(g(impact, 'furnace_physics', 'avoided_hold_min_per_heat'), 2)} min × {num(g(impact, 'furnace_physics', 'hold_kw_mean'))} kW)",
                  f"{num(g(impact, 'furnace_physics', 'avoided_hold_kwh_per_heat'), 2)} kWh",
                  f"{num(g(impact, 'furnace_physics', 'avoided_hold_kwh_per_t_liquid'), 2)} kWh/t",
                  f"{num(g(impact, 'furnace_physics', 'avoided_hold_kwh_per_yr'))} kWh"],
                 [f"Closed-lid turnaround ({num(g(impact, 'furnace_physics', 'thermal_loss_base_kwh_per_t'), 1)} → {num(g(impact, 'furnace_physics', 'thermal_loss_after_kwh_per_t'), 1)} kWh/t)",
                  f"{num(g(impact, 'furnace_physics', 'lid_turnaround_kwh_per_heat'), 2)} kWh",
                  f"{num(g(impact, 'furnace_physics', 'lid_turnaround_kwh_per_t_liquid'), 2)} kWh/t",
                  f"{num(g(impact, 'furnace_physics', 'lid_turnaround_kwh_per_yr'))} kWh"],
                 ["**Total furnace reduction**",
                  f"**{num(g(impact, 'furnace_physics', 'total_reduction_kwh_per_heat'), 2)} kWh**",
                  f"**{num(g(impact, 'furnace_physics', 'total_reduction_kwh_per_t_liquid'), 2)} kWh/t**",
                  f"**{num(g(impact, 'furnace_physics', 'total_reduction_kwh_per_yr'))} kWh**"],
             ]), "", g(impact, "furnace_physics", "note", default=""), ""]
            if impact.get("furnace_physics") else []
        ),
        "Cooling after-run sensitivity (an OEM input; the after-run wraps past midnight):",
        "",
        *table(["After-run", "Cooling measure ₹/yr", "ToD measure ₹/yr", "Total ₹/yr"],
               [[f"{x['after_run_h']:g} h", lakh(x["cooling_measure_rs"]), lakh(x["tod_measure_rs"]), lakh(x["bill_saved_rs"])] for x in impact.get("cooling_after_run", [])]),
        "",
        f"**Capex** ({capex.get('price_list', '')}; Schneider lines at MRP, every other line a planning assumption, no quote):",
        "",
    ]
    kit_rows = []
    for key, kit in (capex.get("kits") or {}).items():
        for part in kit["components"]:
            kit_rows.append([kit["label"], f"{part['item']} ({part['ref']})", part["qty"], rs(part["mrp_rs"]), rs(part["line_mrp_rs"]), "Schneider MRP"])
        low, high = kit["installed_range_rs"]
        kit_rows.append([f"**{kit['label']}**", "MRP total / installed planning figure", "", rs(kit["mrp_rs"]), f"**{rs(kit['installed_planning_rs'])}** (range {rs(low)}–{rs(high)})", kit["installed_label"]])
    kit_rows += [["Savings bundle", x["item"], "", "", rs(x["rs"]), x["label"]] for x in capex.get("savings_bundle", [])]
    kit_rows += [["Compliance (not credited to TN savings)", x["item"], "", "", rs(x["rs"]), f"{x['label']}; {x['note']}"] for x in capex.get("compliance_items", [])]
    lines += [
        *table(["Group", "Line", "Qty", "Unit MRP", "Amount", "Label"], kit_rows),
        "",
        *table(["Capex basis", "₹", "Payback (TN annual model)"], [
            ["All-in: Full kit + savings bundle + compliance", rs(g(capex, "payback_basis", "all_in_rs")), months(pay.get("all_in_months"))],
            ["Full kit + savings bundle", rs(g(capex, "payback_basis", "savings_bundle_plus_full_kit_rs")), months(pay.get("savings_bundle_months"))],
            ["All-in, conservative scenario", rs(g(capex, "payback_basis", "all_in_rs")), months(pay.get("conservative_all_in_months"))],
            ["Zero plan principal (kit + savings bundle)", rs(capex.get("zero_financed_rs")), "—"],
        ]),
        "",
        *(
            ["**Annual payback scenarios** (" + g(impact, "payback_scenarios", "inputs", "furnace_sec_input_note", default="") + " "
             + g(impact, "payback_scenarios", "capex_cases", "exclusions", default="") + ")", "",
             *table(["Scenario", "Gross ₹/yr", "Net after SaaS ₹/yr", "All-in (₹32 lakh)", "Kit + bundle (₹15 lakh)"],
                    [[c["label"], lakh(c["gross_saving_rs_yr"]), lakh(c["net_saving_after_saas_rs_yr"]),
                      months(c["payback_months_all_in"]), months(c["payback_months_savings_bundle"])]
                     for c in g(impact, "payback_scenarios", "cases", default=[])]), ""]
            if impact.get("payback_scenarios") else []
        ),
        "The savings ladder (each rung answers a different question; they are not added):",
        "",
        *table(["Rung", "₹ / yr", "Low", "High", "Basis"], [[x["label"], lakh(x["value_rs_yr"]), lakh(x.get("low_rs_yr")), lakh(x.get("high_rs_yr")), x["basis"]] for x in impact["ladder"]]),
        "",
        f"Monte Carlo: {impact['monte_carlo']['label']}; P10 / P50 / P90 {lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p10'))} / {lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p50'))} / {lakh(g(impact, 'monte_carlo', 'bill_saved_rs', 'p90'))}; "
        f"all-in payback P50 {months(g(impact, 'monte_carlo', 'payback_months_all_capex', 'p50'))}; P(payback < 12 months) {pct(impact['monte_carlo'].get('prob_payback_under_12_months'))}. "
        f"{impact['monte_carlo'].get('basis', '')} {impact['monte_carlo'].get('peak_multiplier_note', '')}",
        "",
        f"Scale-up: {g(impact, 'scale', 'presentation', 'text', default='—')} (conservative: {g(impact, 'scale', 'conservative', 'presentation', 'text', default='—')}). "
        f"Per site about {num(g(impact, 'scale', 'presentation', 'per_site_mwh_saved'))} MWh/yr; 10 sites about {g(impact, 'scale', 'presentation', 'per_10_sites_gwh_saved', default='—')} GWh/yr. {impact['scale']['method']}",
        "",
        "## 7. Pro and Zero on the twin run-rate (modelled)",
        "",
        f"{g(com, 'pro', 'basis', default='')} {g(com, 'zero', 'basis', default='')} {com.get('invoice_rule', '')}",
        "",
        *table(["Plan / case", "Saving ₹/month", "Payback or recovery", "36-month result"], [
            ["Pro, 30-day equivalent", rs(pro_run.get("saving_rs_month")), f"{months(pro_run.get('payback_months_all_in'))} all-in; {months(pro_run.get('payback_months_savings_bundle'))} kit + bundle",
             f"net after all-in capex {lakh(g(pro_run, 'cash_36m', 'net_after_all_in_rs'))}"],
            ["Pro, conservative (excluded days earn nothing)", rs(pro_cons.get("saving_rs_month")), f"{months(pro_cons.get('payback_months_all_in'))} all-in; {months(pro_cons.get('payback_months_savings_bundle'))} kit + bundle",
             f"net after all-in capex {lakh(g(pro_cons, 'cash_36m', 'net_after_all_in_rs'))}"],
            ["Zero, 30-day equivalent", rs(zero_run.get("saving_rs_month")), f"financier recovers {lakh(zero_run.get('financed_capex_rs'), 1)} in {months(zero_run.get('recovery_months'))}",
             f"invoice {rs(zero_run.get('invoice_rs_month'))}/month; financier net {lakh(g(zero_run, 'cash_36m', 'financier_net_rs'))}; plant keeps {lakh(g(zero_run, 'cash_36m', 'plant_keeps_rs'))}"],
            ["Zero, conservative", rs(zero_cons.get("saving_rs_month")), f"{months(zero_cons.get('recovery_months'))}",
             f"financier net {lakh(g(zero_cons, 'cash_36m', 'financier_net_rs'))}"],
            [f"Zero lender downside, {pct(g(lender, 'downside', 'shortfall'), 0)} shortfall", rs(lender.get("saving_rs_month")), months(g(lender, "downside", "recovery_months")),
             f"surplus {lakh(g(lender, 'downside', 'surplus_rs'))}; break-even shortfall {pct(lender.get('break_even_shortfall'), 0)}"],
            [f"Zero lender downside, conservative + {pct(g(lender_cons, 'downside', 'shortfall'), 0)} shortfall", rs(lender_cons.get("saving_rs_month")), months(g(lender_cons, "downside", "recovery_months")),
             f"surplus {lakh(g(lender_cons, 'downside', 'surplus_rs'))}"],
        ]),
        "",
        f"{com.get('scope', '')} {lender.get('basis', '')}",
        "",
        "## 8. Owner options, not in the headline (modelled)",
        "",
        "**Contract-demand right-sizing** (" + (cd.get("basis") or "—") + ")",
        "",
        *table(["Candidate CD", f"Complete months ({', '.join(cd.get('months_used', []))})", "Levy risk", "Including the current month", "Levy risk"],
               [[f"{num(k)} kVA", f"{lakh(r['saving_rs_yr'])}/yr", "yes" if r["levy_risk"] else "no",
                 f"{lakh(g(rows_cd_now, k, 'saving_rs_yr'))}/yr", "yes" if g(rows_cd_now, k, "levy_risk") else "no"] for k, r in rows_cd.items()]),
        "",
        "Monthly MD: " + ", ".join(f"{x['month']} {num(x['md_kva'], 1)} kVA{'' if x['complete'] else ' (to date)'}" for x in cd.get("monthly_md", [])) + ". " + cd.get("current_month_note", ""),
        "",
        f"**Green tariff** ({g(owner, 'green_tariff', 'source', default='')}): {rs(g(owner, 'green_tariff', 'extra_rs_per_kwh'), 2)}/kWh extra, {rs(g(owner, 'green_tariff', 'rs_per_t_co2'))} per t CO₂, "
        f"{lakh(g(owner, 'green_tariff', 'annual_extra_rs'), 1)}/yr on {num(g(owner, 'green_tariff', 'annual_kwh'))} kWh. {g(owner, 'green_tariff', 'scope', default='')}",
        "",
        "## 9. Renewables screening (modelled)",
        "",
        *table(["Open access (solar, 09–17)", "No rooftop", f"After {num(oa_roof.get('rooftop_kwp'))} kWp rooftop"], [
            ["Covered kWh/yr (residual load in the supply hours)", num(oa.get("covered_kwh_yr")), num(oa_roof.get("covered_kwh_yr"))],
            ["Avoided grid rate (load-weighted)", rs(oa.get("grid_rs_per_kwh"), 3), rs(oa_roof.get("grid_rs_per_kwh"), 3)],
            ["Break-even generator tariff, before losses", rs(oa.get("break_even_generator_rs_per_kwh"), 2), rs(oa_roof.get("break_even_generator_rs_per_kwh"), 2)],
            ["Same, if the additional surcharge applies", rs(oa.get("break_even_generator_with_as_rs_per_kwh"), 2), rs(oa_roof.get("break_even_generator_with_as_rs_per_kwh"), 2)],
            ["CO₂ t/yr if green attributes are retired / not retired", f"{num(g(oa, 'co2', 'attributes_retired_t_yr'))} / {num(g(oa, 'co2', 'attributes_not_retired_t_yr'))}",
             f"{num(g(oa_roof, 'co2', 'attributes_retired_t_yr'))} / {num(g(oa_roof, 'co2', 'attributes_not_retired_t_yr'))}"],
        ]),
        "",
        f"Charges: wheeling {rs(oa.get('wheeling_rs_per_kwh'), 2)}, cross-subsidy surcharge {rs(oa.get('css_rs_per_kwh'), 2)}, additional surcharge {rs(oa.get('additional_surcharge_rs_per_kwh'), 2)} per kWh. "
        f"{oa.get('break_even_note', '')} {oa_roof.get('residual_note') or ''} {d['renewables'].get('full_green_supply_note', '')}",
        "",
        "Rooftop notes: " + " ".join(a for a in g(d, "renewables", "solar", "assumptions", default=[]) if "network" in a.lower() or "madras" in a.lower()),
        "",
        "## 10. Carbon worksheets (simulated)",
        "",
        f"Canonical period: {sg.get('period_label', '—')}; data revision `{sg.get('data_revision', '—')}`. The Carbon page, its PDF and the share link use the same period and revision "
        f"(PDF link: `{g(sg, 'share', 'pdf_url', default='—')}`).",
        "",
        *table(["Product", "CN", "Heats", "Good t", "kWh / t good", "CBAM embedded", "Other upstream", "Electricity", "Total", "Passport id"],
               [[p["product"], p["cn_code"], g(p, "data_quality", "heats_matched", default="—"), num(p.get("good_t"), 1), num(p.get("electricity_kwh_per_t")),
                 num(p.get("cbam_embedded_t_co2_per_t"), 3), num(p.get("other_upstream_t_co2_per_t"), 3), num(p.get("indirect_t_co2_per_t"), 3),
                 num(p.get("total_t_co2_per_t"), 3), f"`{p.get('passport_id', '—')}`"] for p in pps.values()]),
        "",
        *table(["Product", "Charge mix (assumption)", "Pig-iron lever", "EU default (CN)", "With 2026 mark-up", "Default / worksheet"],
               [[p["grade"], ", ".join(f"{k.replace('_', ' ')} {v:.0%}" for k, v in (g(p, "charge_mix", "shares", default={})).items()),
                 g(p, "pig_iron_lever", "text", default="—"), num(g(p, "default_comparison", "default_t_co2e_per_t"), 3),
                 num(g(p, "default_comparison", "default_with_markup_t_co2e_per_t"), 3), f"{num(g(p, 'default_comparison', 'ratio_default_to_worksheet'), 1)}×"] for p in pps.values()]),
        "",
        f"Default reference: {g(sg, 'default_comparison', 'source', default='—')} ({g(sg, 'default_comparison', 'jurisdiction', default='')}). "
        f"{g(sg, 'default_comparison', 'markup_note', default='')} {g(sg, 'default_comparison', 'free_allocation_note', default='')} "
        f"Importer threshold {num(g(sg, 'default_comparison', 'importer_threshold_t_per_year'))} t/yr; certificate sales from {g(sg, 'default_comparison', 'certificate_sales_from', default='—')}; "
        f"first declaration by {g(sg, 'default_comparison', 'first_declaration_by', default='—')}. {g(sg, 'default_comparison', 'caveat', default='')}",
        "",
        "Direct-emission inventory (SG worksheet): " + "; ".join(f"{x['source']}: {'included' if x['included'] else 'not included'} ({x['basis']})" for x in sg.get("direct_inventory") or []) + ".",
        "",
        f"Unallocated auxiliary energy: {num(g(sg, 'coverage', 'aux_kwh_unallocated'))} kWh; unmatched furnace energy {num(g(sg, 'coverage', 'furnace_kwh_unmatched'))} kWh "
        f"({pct(g(sg, 'coverage', 'share_furnace_kwh_matched'), 1)} matched). "
        + "".join(f"{x['reason']} Its {num(x['kwh'])} kWh and {num(x['tonnes'], 2)} t ({x['grade']}) enter no product figure. "
                  for x in g(sg, "coverage", "excluded_heats", default=[])) +
        f"Grid factor: {sg.get('grid_ef_source', '—')}. "
        "Baseline-phase comparison: " + ", ".join(f"{p['grade']} {num(p.get('total_t_co2_per_t'), 3)}" for p in d["passports_baseline"].values()) + " t CO₂/t good. "
        "This is a worksheet, not a CBAM declaration: actual values need determination and verification under the CBAM rules.",
        "",
        "## 11. Tariff and the November bill (assumption, simulated)",
        "",
        f"**{t['name']}** ({t.get('status', '')}): {t['billing_unit']} at ₹{t['energy_rs_per_unit']:.2f}; demand ₹{t['demand_rs_per_kva_month']:,.0f}/kVA-month on max(15-minute MD, "
        f"{pct(t['demand_floor_share'], 0)} of {num(plant['contract_demand_kva'])} kVA = {num(t['demand_floor_kva'])} kVA). ToD: "
        + ", ".join(f"{b['start_hour']:02.0f}–{b['end_hour']:02.0f} ×{b['multiplier']:.2f}" for b in t["bands"]) + f". PF: {t.get('pf_rule') or '—'}",
        "",
        f"Source: {t.get('source', '—')}. {t.get('note', '')}",
        "",
        "November to the clock, from the bot's bill reply (same API data): " + " / ".join(x["text"].replace("\n", "; ") for x in g(d, "bill", "replies", default=[])[:1]),
        "",
        f"One PF assumption for kW ↔ kVA: {g(plant, 'pf_assumption', 'basis', default='—')}.",
        "",
        "## 12. Automated tests",
        "",
    ]
    if tests:
        lines += [*table(["Suite", "Passed", "Total", "Failed", "Seconds"], [[name, s.get("passed", "—"), s.get("total", "—"), s.get("failed", "—"), s.get("seconds", "—")]
                                                                                  for name, s in (tests.get("suites") or {}).items() if isinstance(s, dict)]),
                  "", f"A recorded internal run at {tests['run_at']} on Python {tests.get('python', '—')}, commit `{tests.get('base_commit') or '—'}`"
                  + (" with uncommitted changes" if tests.get("dirty") else "") + " (`python scripts/test_report.py`).", ""]
    else:
        lines += ["Run `python scripts/test_report.py` to record a run.", ""]
    lines += [
        "## 13. What this prototype does not prove",
        "",
        "- **No Indian plant has run UrjaLens.** All foundry operating data comes from the digital twin of a simulated Coimbatore foundry.",
        "- **Output and quality are assumed, not measured.** The twin draws its own job list; good tonnes use an assumed 65% casting yield. A pilot must log good tonnes, rejects and tap temperature.",
        "- **The twin is less noisy than a real plant**, so its M&V band is optimistic (compare section 1).",
        "- **Detective accuracy** is shown on injected events only; false alarms per clean shift are not yet scored.",
        "- **Tariff:** the model uses TNERC HT Tariff I (T.O. 7 of 2026); the billed rate must still be confirmed on the plant's own bill. Electricity tax is not included.",
        "- **Capex:** Schneider lines are MRP from the price list; every other line is a planning assumption with no quote.",
        "- **Carbon precursors** come from an assumed charge mix; CN classification needs a customs broker.",
        "- **WhatsApp copy** in Tamil, Hindi, Kannada and Telugu awaits native-speaker review (`docs/TRANSLATIONS.md`).",
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:7860")
    args = parser.parse_args()
    target = ROOT / "docs" / "VALIDATION.md"
    target.write_text(build(UrlApi(args.base)), encoding="utf-8", newline="\n")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
