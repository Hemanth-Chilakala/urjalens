"""
UrjaLens - digital-twin simulation of a typical Indian SME foundry.

Purpose: quantify the benefit of UrjaLens against a clearly stated baseline,
measure by measure, with no double counting (measures are applied cumulatively
in a fixed order and each is credited only with its incremental saving).

Run:  python urjalens_sim.py
Out:  results.json, charts/*.png, carbon_passport_sample.json

Every assumption lives in ASSUMPTIONS below so reviewers can change one number
and re-run. Tariffs and plant parameters are illustrative of an HT industrial
consumer in Tamil Nadu / Gujarat; state tariffs vary.
"""

import json
import os
from copy import deepcopy

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CHARTS = os.path.join(HERE, "charts")
os.makedirs(CHARTS, exist_ok=True)

STEPS_PER_HOUR = 4                  # 15-minute resolution (DISCOM MD interval)
STEPS = 24 * STEPS_PER_HOUR

ASSUMPTIONS = {
    "plant": {
        "description": "Grey/SG-iron foundry, twin-track 1.5 t induction furnace, "
                       "2 shifts (06:00-22:00), exports castings to EU",
        "production_days": 300,
        "non_production_days": 65,
        "heats_per_day": 12,
        "tonnes_per_heat": 1.5,
        "casting_yield": 0.65,          # good castings / liquid metal
        "furnace_power_kw": 1200,       # power-supply rating while melting
    },
    "baseline": {
        "furnace_sec_kwh_per_t": 650,   # liquid metal, incl. holding losses
        # Heats typically follow the shift pattern and run into the evening peak
        "heat_start_hours": [7, 8, 9, 10, 11, 12, 15, 16, 18, 19, 20, 21],
        "compressor_prod_air_kw": 40,   # power needed for useful air
        "compressor_leak_share": 0.30,  # share of compressed air lost to leaks
        "compressor_unload_kw": 8,      # unload/idle power when left on
        "compressor_left_on_24h": True,
        "cooling_kw": 30,
        "cooling_runs_24h": True,
        "night_lighting_kw": 12,
        "power_factor": 0.95,
    },
    "urjalens": {
        "furnace_sec_kwh_per_t": 615,   # holding-time + lid + charge-prep alerts (~5%)
        "compressor_leak_share": 0.10,  # leak survey + weekly leak index
        "compressor_left_on_24h": False,
        "cooling_kw": 24,               # VFD on pump, interlocked with furnace
        "cooling_runs_24h": False,
        "cooling_after_run_h": 2,
        "night_lighting_kw": 5,
        "power_factor": 0.985,          # APFC tuning alerts
    },
    "urjalens_conservative": {          # roughly half the operational gains realised
        "furnace_sec_kwh_per_t": 635,
        "compressor_leak_share": 0.20,
        "compressor_left_on_24h": False,
        "cooling_kw": 27,
        "cooling_runs_24h": False,
        "cooling_after_run_h": 3,
        "night_lighting_kw": 8,
        "power_factor": 0.97,
    },
    "fixed_loads_kw": {                 # (kW, start_hour, end_hour)
        "sand_plant_moulding": (110, 6, 22),
        "fettling_shot_blast": (60, 8, 20),
        "dust_collector": (45, 6, 22),
        "lighting_fans_day": (25, 6, 22),
        "office_misc": (10, 9, 18),
    },
    "tariff": {
        "energy_rs_per_kvah": 7.50,
        "tod_multipliers": {            # illustrative ToD, C&I consumers
            "solar_09_17": 0.90,
            "peak_18_22": 1.20,
            "normal": 1.00,
        },
        "demand_rs_per_kva_month": 600,
    },
    "scheduler": {
        "moulds_initial_stock_heats": 4,  # moulds carried over from previous evening
        "mould_buffer_max_heats": 5,      # floor space for ready moulds
        "shift_start": 6,
        "shift_end": 22,
    },
    "carbon": {
        "grid_ef_t_per_mwh": 0.72,        # CEA CO2 Baseline Database, approx.
        "lpg_ladle_preheat_t_co2_per_day": 0.15,
    },
    "commercials": {
        "kit_capex_rs": 150000,           # meter + 8 CT sensors + 4G gateway + install
        "saas_rs_per_month": 6000,
        "retrofit_capex_rs": 2500000,     # detuned APFC/harmonic filter, cooling VFD, leak repair, furnace lid
    },
}


# --------------------------------------------------------------------------
# Tariff
# --------------------------------------------------------------------------
def tod_multiplier(hour):
    m = ASSUMPTIONS["tariff"]["tod_multipliers"]
    if 9 <= hour < 17:
        return m["solar_09_17"]
    if 18 <= hour < 22:
        return m["peak_18_22"]
    return m["normal"]


HOUR_OF_STEP = np.arange(STEPS) // STEPS_PER_HOUR
TOD = np.array([tod_multiplier(h) for h in HOUR_OF_STEP])


# --------------------------------------------------------------------------
# Scheduler: minimum-cost heat schedule that respects mould availability
# --------------------------------------------------------------------------
def schedule_heats(n_heats, cost_of_hour, s0, buffer_max, start, end):
    """Dynamic programme over (hour, heats poured so far).

    Moulds are produced at a steady rate during the shift. A heat can only be
    poured if a mould set is ready, and ready moulds cannot exceed floor-space
    buffer. The furnace does at most one heat per hour. Returns the list of
    start hours that minimises energy cost.
    """
    hours = list(range(start, end))
    rate = n_heats / len(hours)                 # mould sets produced per hour
    INF = float("inf")
    best = {0: (0.0, [])}
    for i, h in enumerate(hours):
        moulds_available = s0 + rate * i        # made before this hour starts
        nxt = {}
        for done, (cost, path) in best.items():
            for pour in (0, 1):
                d = done + pour
                if d > n_heats or d > moulds_available + 1e-9:
                    continue
                stock_end = s0 + rate * (i + 1) - d
                if stock_end > buffer_max + 1e-9:
                    continue
                c = cost + (cost_of_hour(h) if pour else 0.0)
                if c < nxt.get(d, (INF,))[0]:
                    nxt[d] = (c, path + ([h] if pour else []))
        best = nxt
    if n_heats not in best:
        raise ValueError("No feasible schedule under mould constraints")
    return best[n_heats][1]


# --------------------------------------------------------------------------
# Plant load model (15-minute kW profile for one production day)
# --------------------------------------------------------------------------
def hourly_block(kw, start, end):
    p = np.zeros(STEPS)
    p[start * STEPS_PER_HOUR:end * STEPS_PER_HOUR] = kw
    return p


def furnace_profile(heat_hours, sec):
    plant = ASSUMPTIONS["plant"]
    kwh_per_heat = sec * plant["tonnes_per_heat"]
    p = np.zeros(STEPS)
    cursor = 0                          # one power supply: a heat waits for the previous one
    for h in sorted(heat_hours):
        remaining = kwh_per_heat
        s = max(h * STEPS_PER_HOUR, cursor)
        while remaining > 1e-9:
            kw = min(plant["furnace_power_kw"], remaining * STEPS_PER_HOUR)
            p[s] += kw
            remaining -= kw / STEPS_PER_HOUR
            s += 1
        cursor = s
    return p


def build_day(cfg, production=True):
    """Return dict of load name -> 15-min kW profile."""
    loads = {}
    if production:
        loads["induction_furnace"] = furnace_profile(cfg["heat_hours"], cfg["furnace_sec_kwh_per_t"])
        for name, (kw, a, b) in ASSUMPTIONS["fixed_loads_kw"].items():
            loads[name] = hourly_block(kw, a, b)

    # Compressed air: useful air during shift + leaks whenever compressor is on
    prod_air = ASSUMPTIONS["baseline"]["compressor_prod_air_kw"]
    leak_kw = prod_air * cfg["compressor_leak_share"] / (1 - cfg["compressor_leak_share"])
    comp = np.zeros(STEPS)
    if production:
        comp += hourly_block(prod_air + leak_kw, 6, 22)
    if cfg["compressor_left_on_24h"]:
        off_shift = comp == 0
        comp[off_shift] = leak_kw + ASSUMPTIONS["baseline"]["compressor_unload_kw"]
    loads["compressors"] = comp

    # Cooling water pumps / tower
    if cfg["cooling_runs_24h"]:
        cool = np.full(STEPS, float(cfg["cooling_kw"]))
    else:
        cool = np.zeros(STEPS)
        if production:
            on = loads["induction_furnace"] > 0
            idx = np.where(on)[0]
            if len(idx):
                end = min(STEPS, idx.max() + 1 + cfg["cooling_after_run_h"] * STEPS_PER_HOUR)
                cool[idx.min():end] = cfg["cooling_kw"]
    loads["cooling_water"] = cool

    # Night / non-production lighting and standby
    night = np.zeros(STEPS)
    if production:
        night[:6 * STEPS_PER_HOUR] = cfg["night_lighting_kw"]
        night[22 * STEPS_PER_HOUR:] = cfg["night_lighting_kw"]
    else:
        night[:] = cfg["night_lighting_kw"]
    loads["standby_lighting"] = night
    return loads


# --------------------------------------------------------------------------
# Annual energy, bill and carbon
# --------------------------------------------------------------------------
def evaluate(cfg):
    plant = ASSUMPTIONS["plant"]
    tar = ASSUMPTIONS["tariff"]
    pf = cfg["power_factor"]

    prod = build_day(cfg, production=True)
    idle = build_day(cfg, production=False)
    prod_kw = sum(prod.values())
    idle_kw = sum(idle.values())

    kwh_prod_day = prod_kw.sum() / STEPS_PER_HOUR
    kwh_idle_day = idle_kw.sum() / STEPS_PER_HOUR
    annual_kwh = kwh_prod_day * plant["production_days"] + kwh_idle_day * plant["non_production_days"]
    annual_kvah = annual_kwh / pf

    energy_cost = (
        (prod_kw * TOD).sum() / STEPS_PER_HOUR * plant["production_days"]
        + (idle_kw * TOD).sum() / STEPS_PER_HOUR * plant["non_production_days"]
    ) / pf * tar["energy_rs_per_kvah"]

    md_kva = prod_kw.max() / pf
    demand_cost = md_kva * tar["demand_rs_per_kva_month"] * 12

    liquid_t = plant["heats_per_day"] * plant["tonnes_per_heat"] * plant["production_days"]
    good_t = liquid_t * plant["casting_yield"]
    scope2_t = annual_kwh / 1000 * ASSUMPTIONS["carbon"]["grid_ef_t_per_mwh"]
    scope1_t = ASSUMPTIONS["carbon"]["lpg_ladle_preheat_t_co2_per_day"] * plant["production_days"]

    by_load = {k: round(v.sum() / STEPS_PER_HOUR * plant["production_days"]
                        + idle.get(k, np.zeros(STEPS)).sum() / STEPS_PER_HOUR * plant["non_production_days"])
               for k, v in prod.items()}

    return {
        "annual_kwh": annual_kwh,
        "annual_kvah": annual_kvah,
        "energy_cost_rs": energy_cost,
        "demand_cost_rs": demand_cost,
        "total_cost_rs": energy_cost + demand_cost,
        "max_demand_kva": md_kva,
        "peak_window_kwh_share": float(
            prod_kw[(HOUR_OF_STEP >= 18) & (HOUR_OF_STEP < 22)].sum() / prod_kw.sum()),
        "sec_site_kwh_per_t_good": annual_kwh / good_t,
        "scope1_t": scope1_t,
        "scope2_t": scope2_t,
        "co2_t_per_t_good": (scope1_t + scope2_t) / good_t,
        "good_castings_t": good_t,
        "kwh_by_load": by_load,
        "_profile_prod": prod_kw,
    }


def make_measures(u):
    """The six UrjaLens measures, applied cumulatively in the order a plant adopts them."""
    s = ASSUMPTIONS["scheduler"]
    plant = ASSUMPTIONS["plant"]

    def m_idle(c):
        c["compressor_left_on_24h"] = u["compressor_left_on_24h"]
        c["night_lighting_kw"] = u["night_lighting_kw"]

    def m_leaks(c):
        c["compressor_leak_share"] = u["compressor_leak_share"]

    def m_cooling(c):
        c["cooling_runs_24h"] = u["cooling_runs_24h"]
        c["cooling_kw"] = u["cooling_kw"]
        c["cooling_after_run_h"] = u["cooling_after_run_h"]

    def m_furnace(c):
        c["furnace_sec_kwh_per_t"] = u["furnace_sec_kwh_per_t"]

    def m_schedule(c):
        kwh_heat = c["furnace_sec_kwh_per_t"] * plant["tonnes_per_heat"]
        c["heat_hours"] = schedule_heats(
            plant["heats_per_day"],
            lambda h: kwh_heat * tod_multiplier(h),
            s["moulds_initial_stock_heats"], s["mould_buffer_max_heats"],
            s["shift_start"], s["shift_end"])

    def m_pf(c):
        c["power_factor"] = u["power_factor"]

    return [
        ("Switch off idle loads after shift", m_idle),
        ("Compressed-air leak index + repair", m_leaks),
        ("Cooling-pump interlock + VFD", m_cooling),
        ("Furnace holding-time & lid alerts", m_furnace),
        ("ToD-aware heat scheduling", m_schedule),
        ("Power-factor (APFC) tuning", m_pf),
    ]


def run_scenario(base_cfg, u):
    cfg = deepcopy(base_cfg)
    baseline = evaluate(cfg)
    prev = baseline
    steps = []
    for name, fn in make_measures(u):
        fn(cfg)
        r = evaluate(cfg)
        steps.append({
            "measure": name,
            "kwh_saved": prev["annual_kwh"] - r["annual_kwh"],
            "rs_saved": prev["total_cost_rs"] - r["total_cost_rs"],
            "t_co2_saved": (prev["scope1_t"] + prev["scope2_t"]) - (r["scope1_t"] + r["scope2_t"]),
        })
        prev = r
    return baseline, prev, steps, cfg


def main():
    global TOD
    base_cfg = dict(ASSUMPTIONS["baseline"])
    base_cfg["heat_hours"] = list(base_cfg.pop("heat_start_hours"))

    baseline, final, steps, cfg = run_scenario(base_cfg, ASSUMPTIONS["urjalens"])
    _, cons, cons_steps, _ = run_scenario(base_cfg, ASSUMPTIONS["urjalens_conservative"])

    # Sensitivity of the full package to the state's ToD spread
    sens = []
    for solar, peak in [(0.95, 1.10), (0.90, 1.20), (0.80, 1.20)]:
        ASSUMPTIONS["tariff"]["tod_multipliers"].update(solar_09_17=solar, peak_18_22=peak)
        TOD = np.array([tod_multiplier(h) for h in HOUR_OF_STEP])
        b, f, _, _ = run_scenario(base_cfg, ASSUMPTIONS["urjalens"])
        sens.append({"solar_mult": solar, "peak_mult": peak,
                     "saving_rs": b["total_cost_rs"] - f["total_cost_rs"],
                     "saving_pct": (b["total_cost_rs"] - f["total_cost_rs"]) / b["total_cost_rs"]})
    ASSUMPTIONS["tariff"]["tod_multipliers"].update(solar_09_17=0.90, peak_18_22=1.20)
    TOD = np.array([tod_multiplier(h) for h in HOUR_OF_STEP])

    com = ASSUMPTIONS["commercials"]
    annual_saving = baseline["total_cost_rs"] - final["total_cost_rs"]
    net_saving = annual_saving - com["saas_rs_per_month"] * 12
    payback_months = (com["kit_capex_rs"] + com["retrofit_capex_rs"]) / (net_saving / 12)

    results = {
        "assumptions": ASSUMPTIONS,
        "baseline": {k: v for k, v in baseline.items() if not k.startswith("_")},
        "urjalens": {k: v for k, v in final.items() if not k.startswith("_")},
        "baseline_heat_hours": base_cfg["heat_hours"],
        "optimised_heat_hours": cfg["heat_hours"],
        "measures": steps,
        "summary": {
            "kwh_saved": baseline["annual_kwh"] - final["annual_kwh"],
            "kwh_saved_pct": 1 - final["annual_kwh"] / baseline["annual_kwh"],
            "bill_saved_rs": annual_saving,
            "bill_saved_pct": annual_saving / baseline["total_cost_rs"],
            "t_co2_saved": (baseline["scope1_t"] + baseline["scope2_t"]) - (final["scope1_t"] + final["scope2_t"]),
            "net_saving_after_saas_rs": net_saving,
            "payback_months_all_capex": payback_months,
            "payback_months_kit_only": com["kit_capex_rs"] / (net_saving / 12),
        },
        "conservative": {
            "kwh_saved": baseline["annual_kwh"] - cons["annual_kwh"],
            "kwh_saved_pct": 1 - cons["annual_kwh"] / baseline["annual_kwh"],
            "bill_saved_rs": baseline["total_cost_rs"] - cons["total_cost_rs"],
            "bill_saved_pct": 1 - cons["total_cost_rs"] / baseline["total_cost_rs"],
            "t_co2_saved": (baseline["scope1_t"] + baseline["scope2_t"]) - (cons["scope1_t"] + cons["scope2_t"]),
            "payback_months_all_capex": (com["kit_capex_rs"] + com["retrofit_capex_rs"])
            / ((baseline["total_cost_rs"] - cons["total_cost_rs"] - com["saas_rs_per_month"] * 12) / 12),
            "measures": cons_steps,
        },
        "tod_sensitivity": sens,
    }
    with open(os.path.join(HERE, "results.json"), "w") as f:
        json.dump(results, f, indent=2, default=float)

    passport = {
        "product": "SG-iron pump casing (EN-GJS-500-7), HS 7325 99",
        "installation": "Sample foundry, Coimbatore cluster",
        "reporting_period": "FY 2026-27 (simulated)",
        "method": "Measured site energy allocated per heat by mass; CEA grid factor",
        "direct_emissions_t_co2_per_t": round(final["scope1_t"] / final["good_castings_t"], 3),
        "indirect_emissions_t_co2_per_t": round(final["scope2_t"] / final["good_castings_t"], 3),
        "electricity_kwh_per_t": round(final["sec_site_kwh_per_t_good"]),
        "precursors": "Scrap-based charge; pig-iron share and supplier values captured per heat",
        "data_quality": "15-min metered, gap-filled <1%, audit log retained",
    }
    with open(os.path.join(HERE, "carbon_passport_sample.json"), "w") as f:
        json.dump(passport, f, indent=2)

    make_charts(baseline, final, steps)
    print_summary(results)


# --------------------------------------------------------------------------
# Charts (static, for the PDF and deck)
# --------------------------------------------------------------------------
def make_charts(baseline, final, steps):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    SURFACE, INK, INK2, MUTED, GRID, AXIS = "#fcfcfb", "#0b0b0b", "#52514e", "#898781", "#e1e0d9", "#c3c2b7"
    BASE, NEW = "#898781", "#008300"
    plt.rcParams.update({
        "font.family": "Segoe UI", "font.size": 11, "text.color": INK,
        "axes.edgecolor": AXIS, "axes.labelcolor": INK2, "xtick.color": MUTED, "ytick.color": MUTED,
        "axes.facecolor": SURFACE, "figure.facecolor": SURFACE,
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.8, "axes.axisbelow": True,
    })

    # 1. Hourly energy with ToD bands (15-min spikes aggregated so the shift is readable)
    hb = baseline["_profile_prod"].reshape(24, STEPS_PER_HOUR).mean(axis=1)
    hf = final["_profile_prod"].reshape(24, STEPS_PER_HOUR).mean(axis=1)
    edges = np.arange(25)
    top = max(hb.max(), hf.max()) * 1.18
    fig, ax = plt.subplots(figsize=(11, 4.6))
    ax.axvspan(9, 17, color="#fdf3d6", zorder=0)
    ax.axvspan(18, 22, color="#f7dede", zorder=0)
    ax.text(13, top * 0.94, "Solar hours: tariff -10%", ha="center", color=INK2, fontsize=10)
    ax.text(20, top * 0.94, "Evening peak: +20%", ha="center", color=INK2, fontsize=10)
    ax.stairs(hb, edges, color=BASE, lw=2, label="Baseline")
    ax.stairs(hf, edges, color=NEW, lw=2, label="With UrjaLens")
    ax.set_xlim(0, 24)
    ax.set_ylim(0, top)
    ax.set_xticks(range(0, 25, 2))
    ax.set_xticklabels([f"{h:02d}:00" for h in range(0, 25, 2)])
    ax.set_ylabel("Energy drawn in the hour (kWh)")
    ax.set_title("A production day: melting moves out of the evening peak into solar hours",
                 loc="left", fontsize=13, color=INK, pad=12)
    ax.legend(loc="upper left", frameon=False, bbox_to_anchor=(0, 0.88))
    fig.tight_layout()
    fig.savefig(os.path.join(CHARTS, "load_profile.png"), dpi=200)
    plt.close(fig)

    # 2. Savings by measure (horizontal bars, single series)
    names = [s["measure"] for s in steps]
    vals = [s["rs_saved"] / 1e5 for s in steps]
    fig, ax = plt.subplots(figsize=(11, 4.4))
    y = np.arange(len(names))[::-1]
    ax.barh(y, vals, color=NEW, height=0.6)
    for yi, v in zip(y, vals):
        ax.text(v + 0.15, yi, f"Rs {v:.1f} L", va="center", color=INK, fontsize=10)
    ax.set_yticks(y)
    ax.set_yticklabels(names, color=INK2)
    ax.set_xlabel("Annual saving (Rs lakh)")
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, max(vals) * 1.18)
    total = sum(vals)
    ax.set_title(f"Where the Rs {total:.1f} lakh/yr comes from (incremental, no double counting)",
                 loc="left", fontsize=13, color=INK, pad=12)
    fig.tight_layout()
    fig.savefig(os.path.join(CHARTS, "savings_by_measure.png"), dpi=200)
    plt.close(fig)

    # 3. Before/after KPIs - small multiples, one axis each
    kpis = [
        ("Electricity per tonne\nof good castings (kWh/t)", baseline["sec_site_kwh_per_t_good"], final["sec_site_kwh_per_t_good"], "{:,.0f}"),
        ("Annual energy bill\n(Rs crore)", baseline["total_cost_rs"] / 1e7, final["total_cost_rs"] / 1e7, "{:.2f}"),
        ("Carbon intensity\n(t CO2 / t good castings)", baseline["co2_t_per_t_good"], final["co2_t_per_t_good"], "{:.2f}"),
    ]
    fig, axes = plt.subplots(1, 3, figsize=(11, 3.8))
    for ax, (label, b, f_, fmt) in zip(axes, kpis):
        ax.bar([0, 1], [b, f_], color=[BASE, NEW], width=0.55)
        for x, v in zip([0, 1], [b, f_]):
            ax.text(x, v * 1.02, fmt.format(v), ha="center", va="bottom", color=INK, fontsize=11)
        ax.set_xticks([0, 1])
        ax.set_xticklabels(["Baseline", "UrjaLens"], color=INK2)
        ax.set_title(label, fontsize=11, color=INK)
        ax.set_ylim(0, b * 1.2)
        ax.grid(axis="x", visible=False)
        ax.tick_params(axis="y", labelsize=9)
    fig.tight_layout()
    fig.savefig(os.path.join(CHARTS, "kpis_before_after.png"), dpi=200)
    plt.close(fig)


def print_summary(r):
    b, u, s = r["baseline"], r["urjalens"], r["summary"]
    print(f"Baseline:  {b['annual_kwh']/1e6:.3f} GWh  Rs {b['total_cost_rs']/1e7:.2f} cr  "
          f"MD {b['max_demand_kva']:.0f} kVA  SEC {b['sec_site_kwh_per_t_good']:.0f} kWh/t  "
          f"CO2 {b['co2_t_per_t_good']:.3f} t/t  peak-share {b['peak_window_kwh_share']:.1%}")
    print(f"UrjaLens:  {u['annual_kwh']/1e6:.3f} GWh  Rs {u['total_cost_rs']/1e7:.2f} cr  "
          f"MD {u['max_demand_kva']:.0f} kVA  SEC {u['sec_site_kwh_per_t_good']:.0f} kWh/t  "
          f"CO2 {u['co2_t_per_t_good']:.3f} t/t  peak-share {u['peak_window_kwh_share']:.1%}")
    print(f"Heats baseline {r['baseline_heat_hours']}\nHeats optimised {r['optimised_heat_hours']}")
    for m in r["measures"]:
        print(f"  {m['measure']:<38} {m['kwh_saved']:>10,.0f} kWh  Rs {m['rs_saved']/1e5:6.2f} L  {m['t_co2_saved']:6.1f} tCO2")
    print(f"Saved: {s['kwh_saved']:,.0f} kWh ({s['kwh_saved_pct']:.1%}), Rs {s['bill_saved_rs']/1e5:.1f} L "
          f"({s['bill_saved_pct']:.1%}), {s['t_co2_saved']:.0f} tCO2; net of SaaS Rs {s['net_saving_after_saas_rs']/1e5:.1f} L; "
          f"payback {s['payback_months_all_capex']:.1f} mo (all capex), {s['payback_months_kit_only']:.1f} mo (kit)")
    c = r["conservative"]
    print(f"Conservative: {c['kwh_saved']:,.0f} kWh ({c['kwh_saved_pct']:.1%}), Rs {c['bill_saved_rs']/1e5:.1f} L "
          f"({c['bill_saved_pct']:.1%}), {c['t_co2_saved']:.0f} tCO2, payback {c['payback_months_all_capex']:.1f} mo")
    for x in r["tod_sensitivity"]:
        print(f"  ToD solar x{x['solar_mult']} peak x{x['peak_mult']}: Rs {x['saving_rs']/1e5:.1f} L ({x['saving_pct']:.1%})")


if __name__ == "__main__":
    main()
