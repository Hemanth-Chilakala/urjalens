"""Cluster-typical plant: the yearly model re-run at 1,200 kWh per good tonne.

The engine is not changed. A copy of the default config has every load outside
the melt scaled by one factor, in the before and the after practices alike, so
that the before plant uses 1,200 kWh per good tonne (TERI 2015, upper figure for
Coimbatore induction foundries). Furnace energy, yield, tariff, contract demand,
costs and the software fee stay as they are. A last case keeps our plant and
removes the cooling line, for the question of the coil-cooling after-run. The middle estimate is made as the
headline is: the seeded Monte Carlo P50, with the same seed and number of draws.

    python scripts/cluster_case.py [--out docs/cluster_case.json] [--draws 5000]
"""

from __future__ import annotations

import argparse
import json
from dataclasses import replace
from pathlib import Path

from urjalens import annual
from urjalens.config import DEFAULT, PlantConfig
from urjalens.uncertainty import monte_carlo

TARGET = 1200.0
# Version B keeps coil cooling as it is: its pumps serve the furnace, not the shop.
COOLING_TIED = "cooling_water"


def scaled(cfg: PlantConfig, f: float, cooling: bool = True) -> PlantConfig:
    """Every load outside the melt times ``f`` (cooling too unless ``cooling`` is False)."""
    c = f if cooling else 1.0
    loads = replace(cfg.loads,
                    fixed={k: (kw * f, a, b) for k, (kw, a, b) in cfg.loads.fixed.items()},
                    compressor_prod_air_kw=cfg.loads.compressor_prod_air_kw * f,
                    compressor_unload_kw=cfg.loads.compressor_unload_kw * f)

    def practices(p):
        return replace(p, cooling_kw=p.cooling_kw * c, night_lighting_kw=p.night_lighting_kw * f)

    unc = replace(cfg.uncertainty, cooling_kw_after=tuple(v * c for v in cfg.uncertainty.cooling_kw_after))
    return replace(cfg, loads=loads, baseline=practices(cfg.baseline), urjalens=practices(cfg.urjalens),
                   conservative=practices(cfg.conservative), uncertainty=unc)


def without_cooling(cfg: PlantConfig) -> PlantConfig:
    """The coil-cooling practice left as it is before (24 h at full power): the cooling line is removed."""
    keep = {"cooling_kw": cfg.baseline.cooling_kw, "cooling_runs_24h": cfg.baseline.cooling_runs_24h,
            "cooling_after_run_h": cfg.baseline.cooling_after_run_h}
    k = cfg.baseline.cooling_kw
    return replace(cfg, urjalens=replace(cfg.urjalens, **keep), conservative=replace(cfg.conservative, **keep),
                   uncertainty=replace(cfg.uncertainty, cooling_kw_after=(k, k, k)))


def before(cfg: PlantConfig) -> dict:
    return annual.evaluate(cfg.baseline, annual.baseline_heat_hours(cfg), cfg)


def solve_factor(cfg: PlantConfig, cooling: bool) -> float:
    """Annual kWh is linear in f, so two evaluations give the exact factor."""
    one, zero = before(scaled(cfg, 1.0, cooling)), before(scaled(cfg, 0.0, cooling))
    good_t = one["good_castings_t"]
    side = one["annual_kwh"] - zero["annual_kwh"]
    return (TARGET * good_t - zero["annual_kwh"]) / side


def case(cfg: PlantConfig, draws: int) -> dict:
    tn = annual.tn_results(cfg)
    mc = monte_carlo(cfg, draws=draws)
    b = tn["baseline"]
    lines = {m["measure"]: round(m["rs_saved"]) for m in tn["measures"]}
    cooling = annual.cooling_after_run_sensitivity(cfg, (2, 4, 6)) if cfg.urjalens.cooling_after_run_h else []
    return {
        "before_kwh_per_t_good": b["sec_site_kwh_per_t_good"],
        "after_kwh_per_t_good": tn["urjalens"]["sec_site_kwh_per_t_good"],
        "annual_kwh_before": b["annual_kwh"], "bill_before_rs": b["total_cost_rs"],
        "max_demand_kva_before": b["max_demand_kva"], "billable_kva_before": b["billable_kva"],
        "kwh_by_load_before": b["kwh_by_load"],
        "middle": {k: mc[k]["p50"] for k in ("bill_saved_rs", "bill_saved_pct", "kwh_saved", "t_co2_saved",
                                              "payback_months_all_capex")},
        "middle_range_rs": [mc["bill_saved_rs"]["p10"], mc["bill_saved_rs"]["p90"]],
        "prob_payback_under_12_months": mc["prob_payback_under_12_months"],
        "every_fix": {"bill_saved_rs": tn["summary"]["bill_saved_rs"], "kwh_saved": tn["summary"]["kwh_saved"],
                      "t_co2_saved": tn["summary"]["t_co2_saved"],
                      "payback_months_all_capex": tn["summary"]["payback_months_all_capex"]},
        "every_fix_lines_rs": lines,
        "cooling_after_run": [{"h": r["after_run_h"], "cooling_rs": r["cooling_measure_rs"],
                               "bill_saved_rs": r["bill_saved_rs"]} for r in cooling],
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="docs/cluster_case.json")
    ap.add_argument("--draws", type=int, default=DEFAULT.uncertainty.draws)
    args = ap.parse_args()
    out = {"target_kwh_per_t_good": TARGET, "draws": args.draws, "seed": DEFAULT.uncertainty.seed,
           "provenance": "modelled",
           "method": "Loads outside the melt scaled by one factor in before and after practices; furnace, "
                     "yield, tariff, contract demand, costs and fee unchanged. Middle = Monte Carlo P50, "
                     "as the headline."}
    out["control_default"] = case(DEFAULT, args.draws)
    f_a = solve_factor(DEFAULT, cooling=True)
    f_b = solve_factor(DEFAULT, cooling=False)
    out["a_all_side_loads"] = {"factor": f_a, **case(scaled(DEFAULT, f_a, True), args.draws)}
    out["b_cooling_kept"] = {"factor": f_b, **case(scaled(DEFAULT, f_b, False), args.draws)}
    # Not a cluster case: our plant with the cooling line taken out, for the after-run question.
    out["c_no_cooling_line"] = case(without_cooling(DEFAULT), args.draws)
    path = Path(args.out)
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf8")
    for key in ("control_default", "a_all_side_loads", "b_cooling_kept", "c_no_cooling_line"):
        r = out[key]
        m = r["middle"]
        print(f"{key}: f={r.get('factor', 1):.4f} SEC {r['before_kwh_per_t_good']:.1f} -> "
              f"{r['after_kwh_per_t_good']:.1f}; middle Rs {m['bill_saved_rs']/1e5:.2f} lakh "
              f"({m['bill_saved_pct']:.2%}), payback {m['payback_months_all_capex']:.1f} months, "
              f"{m['t_co2_saved']:.0f} t CO2; every fix Rs {r['every_fix']['bill_saved_rs']/1e5:.2f} lakh")


if __name__ == "__main__":
    main()
