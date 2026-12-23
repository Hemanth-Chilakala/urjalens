"""Fresh holdout for the peak-melting detective, with an independent answer key.

The protocol (question, definition of "avoidable", scoring, seed, pass bar) is in
``docs/PEAK_HOLDOUT.md`` and was written before this file. In short: generated plant
days come from ``scripts/stress_v2.py``; the cheapest feasible plan for each day
comes from the exact dynamic programme below, which imports nothing from the
detector or the scheduler; the detector runs unchanged.

This file runs the SECOND holdout, on a detector that asks a question. The first
run (seed 40961723, failed) is frozen in ``docs/peak_holdout.json``; its code is
commit 2991495. ``summarise`` is its scoring, kept because the tables still use it.

    python scripts/peak_holdout.py --workers 4                      # the second holdout
    python scripts/peak_holdout.py --seed 7 --share 0.1 --no-write  # harness check
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import sys
import time
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stress_v2 as gen  # noqa: E402

FIRST_SEED = 40961723          # spent: the first, failed run
SEED = 73120586                 # the second run; used nowhere else in the repository
CUTOFF_RS = 500.0               # the detector's published cutoff
JSON_PATH = gen.ROOT / "docs" / "peak_holdout_2.json"
MD_PATH = gen.ROOT / "docs" / "PEAK_HOLDOUT.md"
MD_BEGIN, MD_END = "<!-- PEAK_HOLDOUT_2_RESULTS:BEGIN -->", "<!-- PEAK_HOLDOUT_2_RESULTS:END -->"

DAY_OPEN, DAY_CLOSE = gen.SHIFT                       # 06:00-22:00, minutes
MIN_GAP = int(gen.DET_SHAPE.gap_min[0])               # minutes between two heats
FLOOR_SETS = int(gen.CFG.scheduler.mould_buffer_max_heats)
MOULD_EVERY_MIN = 60 / gen.CFG.scheduler.mould_supply_sets_per_hour
PEAK = gen.band_minutes("peak")
RATE = gen.tariff_rate(pd.date_range(gen.WEEKDAY, periods=gen.MIN_PER_DAY, freq="min"))
FAR = 10 ** 6

GROUPS = {                      # name: (days, label)
    "avoidable_evening": (90, "Built avoidable, evening"),
    "avoidable_morning": (60, "Built avoidable, morning"),
    "late_moulds": (40, "Built unavoidable, late moulds"),
    "floor_full": (40, "Built unavoidable, floor full"),
    "no_room": (40, "Built with no room"),
    "no_peak": (90, "Built with no peak melting"),
}
REASONS = ("heats miscounted", "no plan to compare with", "mould assumption", "coarse plan")


# ------------------------------------------------------------------ the answer key

def cheapest(shapes, earliest_tap, latest_tap, rate=RATE, open_=DAY_OPEN, close=DAY_CLOSE,
             gap=MIN_GAP, no_melt=(gen.LUNCH,)):
    """Cheapest starts for heats poured in order, exact to the minute.

    ``shapes[i]`` is heat i's kW per minute. It must be tapped (end) between
    ``earliest_tap[i]`` and ``latest_tap[i]``. Returns (rupees, starts), or
    (inf, None) if no plan is feasible.
    """
    n_t = close + 1
    best_prev, back = None, []
    for i, shape in enumerate(shapes):
        length = len(shape)
        start = np.arange(n_t)
        ok = (start >= open_) & (start + length <= close)
        ok &= (start + length >= earliest_tap[i]) & (start + length <= latest_tap[i])
        for a, b in no_melt:
            ok &= ~((start < b) & (start + length > a))
        cost = np.full(n_t, np.inf)
        for t in np.flatnonzero(ok):
            cost[t] = float(shape @ rate[t:t + length]) / 60
        if best_prev is None:
            total, came = cost, np.full(n_t, -1)
        else:
            step = len(shapes[i - 1]) + gap
            total, came = np.full(n_t, np.inf), np.full(n_t, -1)
            running, arg = np.inf, -1
            for t in range(step, n_t):
                if best_prev[t - step] < running:
                    running, arg = best_prev[t - step], t - step
                if np.isfinite(running) and np.isfinite(cost[t]):
                    total[t], came[t] = cost[t] + running, arg
        back.append(came)
        best_prev = total
    if best_prev is None:
        return 0.0, []
    t = int(np.argmin(best_prev))
    if not np.isfinite(best_prev[t]):
        return float("inf"), None
    value, starts = float(best_prev[t]), [t]
    for came in reversed(back[1:]):
        t = int(came[t])
        starts.append(t)
    return value, starts[::-1]


def tap_windows(ready, floor=FLOOR_SETS):
    """A heat needs its mould set, and must leave before the set that overfills the floor."""
    n = len(ready)
    return list(ready), [ready[i + floor] if floor and i + floor < n else FAR for i in range(n)]


def detector_mould_windows(n):
    """The detector's assumption: 4 sets at 06:00, then n sets evenly over the shift, room for 5."""
    per_min = n / (DAY_CLOSE - DAY_OPEN)
    stock = float(gen.CFG.scheduler.moulds_initial_stock_heats)
    room = float(gen.CFG.scheduler.mould_buffer_max_heats)
    early = [DAY_OPEN + max(0.0, (j - stock) / per_min) for j in range(1, n + 1)]
    late = [DAY_OPEN + (room - stock + j - 1) / per_min for j in range(1, n + 1)]
    return early, late


def observed_problems(heats, ready):
    """Rules the observed day breaks. It must break none, or the answer key is void."""
    early, late = tap_windows(ready)
    out = []
    for i, h in enumerate(heats):
        a, b = h["start_min"], h["end_min"]
        if a < DAY_OPEN or b > DAY_CLOSE:
            out.append(f"heat {i + 1} outside the shift")
        if a < gen.LUNCH[1] and b > gen.LUNCH[0]:
            out.append(f"heat {i + 1} across lunch")
        if not early[i] <= b <= late[i]:
            out.append(f"heat {i + 1} breaks a mould rule")
        if i and a - heats[i - 1]["end_min"] < MIN_GAP:
            out.append(f"heat {i + 1} too close to the one before")
    return out


# ------------------------------------------------------------------ the cases

def case_plan(rng, group):
    n = {"avoidable_evening": (3, 5), "avoidable_morning": (3, 5), "late_moulds": (4, 5), "floor_full": (7, 8),
         "no_room": (9, 11), "no_peak": (3, 5)}[group]
    n = gen._int(rng, n)
    plan = {"n_heats": n, "first_start": 370 if group in ("avoidable_morning", "floor_full", "no_room") else 600}
    if group == "avoidable_evening":
        plan["move_last_k"] = gen._int(rng, (1, min(3, n - 1)))
    if group == "late_moulds":
        plan["move_last_k"] = gen._int(rng, (1, 2))
    return plan


def mould_ready(rng, group, heats, moved):
    """Minute at which each mould set is ready, consistent with what was observed."""
    taps = [h["end_min"] for h in heats]
    n = len(taps)
    if group == "floor_full":
        ready = [DAY_OPEN] * min(n, FLOOR_SETS)
        ready += [taps[j] + gen._int(rng, (0, 15)) for j in range(n - len(ready))]
    else:
        stock = gen._int(rng, (3, 4))
        ready = [DAY_OPEN if j < stock else
                 int(round(DAY_OPEN + (j - stock + 1) * MOULD_EVERY_MIN)) + gen._int(rng, (-10, 10)) for j in range(n)]
        if group == "late_moulds":
            for j in range(n - moved, n):
                ready[j] = taps[j] - gen._int(rng, (0, 15))
    ready = [min(r, t) for r, t in zip(ready, taps)]
    return [max(r, taps[j - FLOOR_SETS]) if j >= FLOOR_SETS else r for j, r in enumerate(ready)]


def truth(dd, ready):
    """Observed cost, cheapest feasible cost and the two what-ifs for one clean day."""
    heats = dd["heats"]
    furnace = dd["ch"]["furnace"]
    shapes = [furnace[h["start_min"]:h["end_min"]] for h in heats]
    observed = float(furnace @ RATE) / 60
    early, late = tap_windows(ready)
    best, starts = cheapest(shapes, early, late)
    no_floor, _ = cheapest(shapes, *tap_windows(ready, floor=0))
    no_lunch, _ = cheapest(shapes, early, late, no_melt=())
    theirs, _ = cheapest(shapes, *detector_mould_windows(len(shapes)))
    return {"observed_rs": observed, "avoidable_rs": observed - best,
            "peak_kwh": float(furnace[PEAK].sum() / 60), "best_starts": starts,
            "avoidable_if_line_waits_rs": observed - no_floor, "avoidable_if_no_lunch_stop_rs": observed - no_lunch,
            # None: no plan at all fits the detector's assumed moulds.
            "avoidable_detector_moulds_rs": observed - theirs if np.isfinite(theirs) else None}


def truth_class(t):
    if t["peak_kwh"] <= 0:
        return "no_peak"
    return "avoidable" if t["avoidable_rs"] >= CUTOFF_RS else "unavoidable"


def outcome(cls, reported):
    if cls == "avoidable":
        return "hit" if reported else "miss"
    return "false_alarm" if reported else "correct_silence"


def miss_reason(row):
    if row["heats_detected"] != row["heats"]:
        return REASONS[0]
    if row["detector_plan_status"] != "optimal":
        return REASONS[1]
    theirs = row["avoidable_detector_moulds_rs"]
    return REASONS[2] if theirs is None or theirs < CUTOFF_RS else REASONS[3]


def word_for_word(moved, heats, ready):
    """Could the named heats have run at exactly the times the question gives?"""
    early, late = tap_windows(ready)
    for m in moved:
        i = m["heat_no"] - 1
        if i >= len(heats):
            return False
        h, minute = heats[i], int(m["could_run_at"][:2]) * 60 + int(m["could_run_at"][3:])
        if not early[i] <= minute + h["end_min"] - h["start_min"] <= late[i]:
            return False
    return True


# ------------------------------------------------------------------ one case

def run_case(spec):
    try:
        return _run_case(spec)
    except Exception as exc:  # reported, never dropped
        return {"id": spec["id"], "group": spec["group"], "error": f"{type(exc).__name__}: {exc}"}


def _run_case(spec):
    seed, group, day = spec["seed"], spec["group"], gen.WEEKDAY
    rng = gen.rng_for(seed, "peak_holdout", spec["id"])
    side = gen.rng_for(seed, "peak_holdout_moulds", spec["id"])   # keeps the plant signal independent of the mould draw
    plan = case_plan(side, group)
    dd = gen.plant_day(rng, day, plan)
    ready = mould_ready(side, group, dd["heats"], plan.get("move_last_k", 0))
    problems = observed_problems(dd["heats"], ready)
    if problems:
        raise ValueError("observed day breaks the answer key's rules: " + "; ".join(problems))
    others = sum(dd["ch"][c] for c in gen.CHANNELS if c != "furnace")
    if (others.max() + gen.RATED) * (1 + gen.UNMETERED) / dd["pf"].min() > gen.CD:
        raise ValueError("contract demand could bind; the answer key ignores it")
    t = truth(dd, ready)

    hist, _, hist_logs = gen.history(seed, spec["base"], day, 0.02)
    readings = pd.concat([hist, gen.to_frame([dd], rng, 0.02)])
    logs, _ = gen.make_logs(rng, dd["heats"], gen.LOG_PROFILES["normal"])
    heats = gen.match_heat_log(gen.detect_heats(readings["furnace"], gen.RATED),
                               pd.concat([hist_logs, logs], ignore_index=True))
    end = day + pd.Timedelta(days=1)

    # Watch the detector's own plan go by, without changing it.
    seen, original = [], gen._det_mod._peak_plan

    def watch(cfg, d, h, frame):
        result = original(cfg, d, h, frame)
        if d == day:
            seen.append(result)
        return result

    gen._det_mod._peak_plan = watch
    try:
        findings = gen.run_detectives(readings, heats, gen.CFG, day, end)
    finally:
        gen._det_mod._peak_plan = original
    peak = [f for f in findings if f.detective == "peak_melting"]
    own = seen[0] if seen else None
    status = "optimal" if own is not None else "none"
    if own is None:
        for key, (_, solved) in gen._det_mod._PLAN_CACHE.items():
            if key[1] == day and key[-1] == pd.util.hash_pandas_object(gen._det_mod.interpolate_short_gaps(readings).loc[day:end - pd.Timedelta(minutes=1)]).sum():
                status = solved.status
    n_det = int(((heats.start >= day) & (heats.start < end)).sum())
    row = {"id": spec["id"], "group": group, "heats": len(dd["heats"]), "heats_detected": n_det,
           "starts": [h["start_min"] for h in dd["heats"]], "mould_ready": ready, **t,
           "reported": bool(peak), "reported_rs": float(peak[0].to_confirm_rs) if peak else None,
           "detector_estimate_rs": None if own is None else float(own["avoidable_rs"]), "detector_plan_status": status}
    # What the question adds to the totals a plant sees. It must be zero.
    totals = gen._det_mod.group_totals([dict(f.to_dict(), status="open") for f in peak])
    row["counted_rs"] = totals["opportunity_rs_per_month"] + totals["risk_rs_per_month"] + sum(
        abs(f.rs_per_month) + abs(f.kwh_per_month) + abs(f.params["rs_per_occurrence"]) for f in peak)
    row["question"] = peak[0].body if peak else None
    row["word_for_word"] = word_for_word(peak[0].params["moved_heats"], dd["heats"], ready) if peak else None
    row["cls"] = truth_class(t)
    row["outcome"] = outcome(row["cls"], row["reported"])
    row["miss_reason"] = miss_reason(row) if row["outcome"] == "miss" else None
    return row


# ------------------------------------------------------------------ the summary

def median_ci(values, draws=10_000):
    a = np.asarray(values, float)
    if not len(a):
        return None
    rng = np.random.default_rng(0)
    m = np.median(a[rng.integers(0, len(a), (draws, len(a)))], axis=1)
    return {"n": len(a), "median": float(np.median(a)), "ci": [float(v) for v in np.percentile(m, [2.5, 97.5])],
            "p90_abs": float(np.percentile(np.abs(a), 90))}


def rate(k, n):
    return {"k": k, "n": n, "rate": gen.ratio(k, n), "ci": gen.wilson(k, n)}


def summarise(rows):
    good = [r for r in rows if "error" not in r]
    errors = [r for r in rows if "error" in r]
    by = {c: [r for r in good if r["cls"] == c] for c in ("avoidable", "unavoidable", "no_peak")}
    hits = [r for r in good if r["outcome"] == "hit"]
    misses = [r for r in good if r["outcome"] == "miss"]
    alarms = [r for r in good if r["outcome"] == "false_alarm"]
    pct = [(r["reported_rs"] - r["avoidable_rs"]) / r["avoidable_rs"] * 100 for r in hits]
    small = [r for r in good if r["cls"] == "unavoidable" and r["avoidable_rs"] >= 100]
    out = {
        "days": len(rows), "errors": errors,
        "hits": rate(len(hits), len(by["avoidable"])),
        "false_alarms_unavoidable": rate(sum(r["reported"] for r in by["unavoidable"]), len(by["unavoidable"])),
        "false_alarms_no_peak": rate(sum(r["reported"] for r in by["no_peak"]), len(by["no_peak"])),
        "miss_reasons": {k: sum(r["miss_reason"] == k for r in misses) for k in REASONS},
        "money": {"abs_error_pct": median_ci(np.abs(pct)), "signed_error_pct": median_ci(pct),
                  "true_rs_on_hits": sum(r["avoidable_rs"] for r in hits), "reported_rs_on_hits": sum(r["reported_rs"] for r in hits),
                  "true_rs_missed": sum(r["avoidable_rs"] for r in misses),
                  "reported_rs_on_false_alarms": sum(r["reported_rs"] for r in alarms),
                  "true_rs_on_false_alarms": sum(r["avoidable_rs"] for r in alarms)},
        "between_100_and_500": {"n": len(small), "reported": sum(r["reported"] for r in small)},
        "groups": {g: {"days": len(sel), **{c: sum(r["cls"] == c for r in sel) for c in by},
                       **{o: sum(r["outcome"] == o for r in sel) for o in ("hit", "miss", "false_alarm", "correct_silence")}}
                   for g in GROUPS for sel in [[r for r in good if r["group"] == g]]},
        "what_if": {k: {"avoidable_days": sum(r["peak_kwh"] > 0 and r[f] >= CUTOFF_RS for r in good),
                        "hits": sum(r["peak_kwh"] > 0 and r[f] >= CUTOFF_RS and r["reported"] for r in good),
                        "false_alarms": sum(r["reported"] and not (r["peak_kwh"] > 0 and r[f] >= CUTOFF_RS) for r in good)}
                    for k, f in (("line_waits_when_floor_full", "avoidable_if_line_waits_rs"),
                                 ("no_lunch_stop", "avoidable_if_no_lunch_stop_rs"))},
        # Looked at after the run; not part of the declared scoring.
        "exploratory": {
            "false_alarms_explained_by_mould_assumption": sum((r["avoidable_detector_moulds_rs"] or 0) >= CUTOFF_RS for r in alarms),
            "false_alarms": len(alarms),
            "hits_by_heats": {str(n): [sum(r["reported"] for r in s), len(s)] for n in sorted({r["heats"] for r in by["avoidable"]})
                              for s in [[r for r in by["avoidable"] if r["heats"] == n]]}},
        "plan_status": dict(Counter(r["detector_plan_status"] for r in good)),
    }
    m = out["money"]["abs_error_pct"]
    fa = [out["false_alarms_unavoidable"]["rate"], out["false_alarms_no_peak"]["rate"]]
    out["pass_bar"] = [
        {"id": "P1", "text": "Hits on at least 90% of avoidable days", "passed": (out["hits"]["rate"] or 0) >= 0.90},
        {"id": "P2", "text": "False alarms on at most 5% of unavoidable days and of no-peak days",
         "passed": all(v is not None and v <= 0.05 for v in fa)},
        {"id": "P3", "text": "Median absolute money error on hits at most 20%", "passed": m is not None and m["median"] <= 20},
        {"id": "P4", "text": "No crash, and every observed day accepted by the answer key", "passed": not errors}]
    out["passed"] = all(p["passed"] for p in out["pass_bar"])
    return out


def summarise_questions(rows):
    """Scoring of the second protocol."""
    base = summarise(rows)
    good = [r for r in rows if "error" not in r]
    asked = [r for r in good if r["reported"]]
    no = [r for r in asked if r["cls"] != "avoidable"]
    avoidable = [r for r in good if r["cls"] == "avoidable"]
    m = base["money"]["abs_error_pct"]
    out = {
        "days": base["days"], "errors": base["errors"], "asked_when_avoidable": base["hits"],
        "asked_evening": rate(*[len([r for r in avoidable if r["group"] == "avoidable_evening" and q(r)]) for q in (lambda r: r["reported"], lambda r: True)]),
        "asked_morning": rate(*[len([r for r in avoidable if r["group"] == "avoidable_morning" and q(r)]) for q in (lambda r: r["reported"], lambda r: True)]),
        "asked_no_peak": base["false_alarms_no_peak"], "asked_when_unavoidable": base["false_alarms_unavoidable"],
        "answer_no": rate(len(no), len(asked)),
        "word_for_word_yes": rate(sum(bool(r["word_for_word"]) for r in asked), len(asked)),
        "money": base["money"], "counted_rs": sum(r["counted_rs"] for r in good),
        "groups": {g: {**v, "asked": v["hit"] + v["false_alarm"], "answer_no": v["false_alarm"]} for g, v in base["groups"].items()},
        "miss_reasons": base["miss_reasons"], "plan_status": base["plan_status"]}
    out["pass_bar"] = [
        {"id": "Q1", "text": "Asks on at least 90% of avoidable days", "passed": (out["asked_when_avoidable"]["rate"] or 0) >= 0.90},
        {"id": "Q2", "text": "Asks on none of the no-peak days", "passed": out["asked_no_peak"]["n"] > 0 and out["asked_no_peak"]["k"] == 0},
        {"id": "Q3", "text": "Median absolute error of the amount at most 20%", "passed": m is not None and m["median"] <= 20},
        {"id": "Q4", "text": "The question adds ₹0 to every total", "passed": out["counted_rs"] == 0},
        {"id": "Q5", "text": "No crash, and every observed day accepted by the answer key", "passed": not out["errors"]}]
    out["passed"] = all(p["passed"] for p in out["pass_bar"])
    return out


def rs(v):
    return gen._det_mod.rupees(v)


def _r(x):
    lo, hi = x["ci"] or (float("nan"), float("nan"))
    return f"{x['k']} of {x['n']} ({x['rate']:.1%}, 95% interval {lo:.0%} to {hi:.0%})" if x["n"] else "no such days"


def render(res):
    s, m = res["summary"], res["summary"]["money"]
    a = m["abs_error_pct"]
    values = [_r(s["asked_when_avoidable"]), _r(s["asked_no_peak"]),
              f"{a['median']:.1f}% (95% interval {a['ci'][0]:.1f}% to {a['ci'][1]:.1f}%); nine in ten within {a['p90_abs']:.0f}%" if a else "no questions",
              f"{rs(s['counted_rs'])} over {s['days']} days", f"{len(s['errors'])} errors in {s['days']} days"]
    out = [f"Run {res['meta']['generated_at']} · seed {res['meta']['seed']} · {s['days']} simulated days · "
           f"{res['meta']['runtime_s']:.0f} s. All days are in `docs/{JSON_PATH.name}`.", "",
           f"**Verdict: {'pass' if s['passed'] else 'fail'}.**", "", "| Pass bar | Result | |", "|---|---|---|"]
    out += [f"| {p['id']}. {p['text']} | {v} | {'pass' if p['passed'] else '**fail**'} |" for p, v in zip(s["pass_bar"], values)]
    out += ["", "### How often the answer would be \"no\"", "",
            f"- The honest answer was \"no\" on {_r(s['answer_no'])} of the days with a question.",
            f"- On days when the peak melting could not be avoided, it still asked on {_r(s['asked_when_unavoidable'])}.",
            f"- Amounts in those \"no\" questions: {rs(m['reported_rs_on_false_alarms'])}. None of it was counted as a saving.",
            f"- Taken word for word (these heats, at exactly these times), the answer was \"yes\" on {_r(s['word_for_word_yes'])}.",
            "", "### By how the day was built", "",
            "| Built as | Days | Truly avoidable | Unavoidable | No peak | Asked | Answer \"no\" | Avoidable, not asked |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    out += [f"| {GROUPS[g][1]} | {v['days']} | {v['avoidable']} | {v['unavoidable']} | {v['no_peak']} | {v['asked']} | {v['answer_no']} | {v['miss']} |"
            for g, v in s["groups"].items()]
    out += ["", "### Amounts", "",
            f"- On avoidable days: {rs(m['reported_rs_on_hits'])} asked about, {rs(m['true_rs_on_hits'])} truly avoidable.",
            f"- An earlier start helps (evening days): asked on {_r(s['asked_evening'])}. A later start helps (morning days): {_r(s['asked_morning'])}."]
    return "\n".join(out)


def fingerprint():
    files = ("scripts/peak_holdout.py", "scripts/stress_v2.py", "engine/urjalens/config.py", "engine/urjalens/detectives.py",
             "engine/urjalens/heats.py", "engine/urjalens/scheduler.py", "engine/urjalens/tariff.py")
    return {f: hashlib.sha256((gen.ROOT / f).read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:16] for f in files}


def specs(seed, share=1.0):
    return [{"id": f"{g}:{i}", "group": g, "base": i % gen.N_BASES, "seed": seed}
            for g, (n, _) in GROUPS.items() for i in range(max(1, round(n * share)))]


def run(seed=SEED, share=1.0, workers=1):
    t0, todo = time.perf_counter(), specs(seed, share)
    if workers > 1:
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(workers) as pool:
            rows = list(pool.map(run_case, todo, chunksize=4))
    else:
        rows = [run_case(s) for s in todo]
    return gen.clean_json({
        "meta": {"generated_at": pd.Timestamp.now(tz=gen.TZ).isoformat(timespec="seconds"), "seed": seed, "share": share,
                 "runtime_s": time.perf_counter() - t0, "python": platform.python_version(), "numpy": np.__version__,
                 "scipy": __import__("scipy").__version__, "source_sha256": fingerprint()},
        "summary": summarise_questions(rows), "cases": rows})


def write(res):
    if JSON_PATH.exists():
        old = {r["id"]: r.get("outcome") for r in json.loads(JSON_PATH.read_text(encoding="utf-8"))["cases"]}
        moved = [r["id"] for r in res["cases"] if old.get(r["id"]) != r.get("outcome")]
        print(f"compared with the saved run: {len(moved)} of {len(res['cases'])} outcomes changed {moved[:10]}")
    head = json.dumps({k: res[k] for k in ("meta", "summary")}, indent=1)[:-2]
    cases = ",\n  ".join(json.dumps(r) for r in res["cases"])
    JSON_PATH.write_text(f'{head},\n "cases": [\n  {cases}\n ]\n}}\n', encoding="utf-8", newline="\n")
    text = MD_PATH.read_text(encoding="utf-8")
    before, rest = text.split(MD_BEGIN, 1)
    MD_PATH.write_text(before + MD_BEGIN + "\n" + render(res) + "\n" + MD_END + rest.split(MD_END, 1)[1],
                       encoding="utf-8", newline="\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--share", type=float, default=1.0, help="share of the days per group (harness checks only)")
    ap.add_argument("--workers", type=int, default=1)
    ap.add_argument("--no-write", action="store_true", help="print the results and leave the documents alone")
    a = ap.parse_args(argv)
    if (a.seed != SEED or a.share != 1) and not a.no_write:
        ap.error("only the full holdout may write the documents; add --no-write")
    res = run(a.seed, a.share, a.workers)
    if not a.no_write:
        write(res)
    print(render(res))
    for r in res["summary"]["errors"]:
        print("ERROR", r["id"], r["error"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
