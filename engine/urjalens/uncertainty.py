"""Seeded triangular uncertainty on the annual model, with explicit assumptions."""

from __future__ import annotations

from dataclasses import replace
from typing import Callable

import numpy as np

from .annual import STEPS, STEPS_PER_HOUR, _heat_hours, _summary, build_day, evaluate
from .config import DEFAULT, PlantConfig
from .tariff import tod_multiplier

PARAM_LABELS = {
    "furnace_sec_after": "Furnace SEC after (kWh/t liquid metal)",
    "leak_share_after": "Compressed-air leak share after",
    "cooling_kw_after": "Cooling power after (kW)",
    "power_factor_after": "Power factor after",
    "solar_multiplier": "Solar-hours tariff multiplier",
    "peak_multiplier": "Peak-hours tariff multiplier",
    "adoption_factor": "Sustained operational adoption",
}


def _evaluator(cfg: PlantConfig) -> Callable[[dict[str, float]], dict]:
    """Cache invariant baseline profiles, retaining the tariff-specific bill."""
    baseline = evaluate(cfg.baseline, cfg.loads.baseline_heat_start_hours, cfg)
    idle = sum(build_day(cfg.baseline, cfg.loads.baseline_heat_start_hours, cfg, production=False).values())
    annual_profile = (baseline["_profile_prod"] * cfg.plant.production_days_per_year
                      + idle * cfg.plant.non_production_days_per_year) / STEPS_PER_HOUR
    hours = np.arange(STEPS) / STEPS_PER_HOUR

    def trial(values: dict[str, float]) -> dict:
        a = values["adoption_factor"]
        if not 0 <= a <= 1:
            raise ValueError("adoption_factor must lie in [0, 1]")
        def adopted(name: str, sampled: float) -> float:
            before = getattr(cfg.baseline, name)
            return before + a * (sampled - before)

        after = replace(
            cfg.urjalens,
            furnace_sec_kwh_per_t=adopted("furnace_sec_kwh_per_t", values["furnace_sec_after"]),
            compressor_leak_share=adopted("compressor_leak_share", values["leak_share_after"]),
            cooling_kw=adopted("cooling_kw", values["cooling_kw_after"]),
            night_lighting_kw=adopted("night_lighting_kw", cfg.urjalens.night_lighting_kw),
            power_factor=values["power_factor_after"])
        varied = cfg.with_tariff(solar_multiplier=values["solar_multiplier"],
                                 peak_multiplier=values["peak_multiplier"])
        # PF, scheduling and switch-off/interlock booleans are one-off adopted fixes.
        tod = np.array([tod_multiplier(h, varied.tariff) for h in hours])
        energy_cost = float((annual_profile * tod).sum() / cfg.baseline.power_factor
                            * varied.tariff.energy_rs_per_kvah)
        before = {**baseline, "energy_cost_rs": energy_cost,
                  "total_cost_rs": energy_cost + baseline["demand_cost_rs"]}
        final = evaluate(after, _heat_hours(varied, after), varied)
        return _summary(before, final, varied)

    return trial


def monte_carlo(cfg: PlantConfig = DEFAULT, draws: int | None = None, seed: int | None = None) -> dict:
    """Independent triangular draws; quantiles are percentiles, not confidence bounds.

    Tuples in config mean (pessimistic, mode, optimistic), regardless of numeric
    order. A non-positive saving after SaaS has infinite simple payback.
    """
    draws = cfg.uncertainty.draws if draws is None else draws
    seed = cfg.uncertainty.seed if seed is None else seed
    if not isinstance(draws, int) or isinstance(draws, bool) or draws < 1:
        raise ValueError("draws must be a positive integer")
    rng = np.random.default_rng(seed)
    samples, inputs = {}, {}
    for param, label in PARAM_LABELS.items():
        pessimistic, mode, optimistic = getattr(cfg.uncertainty, param)
        left, right = min(pessimistic, optimistic), max(pessimistic, optimistic)
        if not np.isfinite([left, mode, right]).all() or not left <= mode <= right:
            raise ValueError(f"Invalid triangular distribution for {param}")
        samples[param] = (np.full(draws, mode) if left == right
                          else rng.triangular(left, mode, right, size=draws))
        inputs[param] = {"label": label, "distribution": "triangular", "pessimistic": pessimistic,
                         "mode": mode, "optimistic": optimistic, "left": left, "right": right}
    trial = _evaluator(cfg)
    metrics = ("bill_saved_rs", "bill_saved_pct", "kwh_saved", "t_co2_saved", "payback_months_all_capex")
    values = {metric: np.empty(draws) for metric in metrics}
    for i in range(draws):
        result = trial({param: float(sample[i]) for param, sample in samples.items()})
        for metric in metrics:
            values[metric][i] = result[metric]
    output = {"draws": draws, "seed": seed, "inputs": inputs, "provenance": "modelled"}
    for metric, sample in values.items():
        method = "linear" if np.isfinite(sample).all() else "inverted_cdf"
        quantiles = np.quantile(sample, [0.1, 0.5, 0.9], method=method)
        output[metric] = dict(zip(("p10", "p50", "p90"), map(float, quantiles)))
        output[metric]["mean"] = float(sample.mean())
    counts, edges = np.histogram(values["bill_saved_rs"], bins="auto")
    output["histogram"] = {"bin_edges": edges.tolist(), "counts": counts.tolist()}
    output["prob_payback_under_12_months"] = float(np.mean(values["payback_months_all_capex"] < 12))
    return output


def tornado(cfg: PlantConfig = DEFAULT) -> list[dict]:
    """One-at-a-time endpoints with others at mode; low/high mean pessimistic/optimistic."""
    modes = {param: getattr(cfg.uncertainty, param)[1] for param in PARAM_LABELS}
    trial = _evaluator(cfg)
    rows = []
    for param, label in PARAM_LABELS.items():
        low, _, high = getattr(cfg.uncertainty, param)
        saving_low = trial({**modes, param: low})["bill_saved_rs"]
        saving_high = trial({**modes, param: high})["bill_saved_rs"]
        rows.append({"param": param, "label": label, "low_value": low, "high_value": high,
                     "saving_low_rs": saving_low, "saving_high_rs": saving_high,
                     "swing_rs": abs(saving_high - saving_low)})
    return sorted(rows, key=lambda row: row["swing_rs"], reverse=True)
