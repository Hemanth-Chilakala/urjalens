"""Seeded triangular uncertainty on the annual model, with explicit assumptions."""

from __future__ import annotations

from dataclasses import replace
from typing import Callable

import numpy as np

from .annual import _heat_hours, _summary, baseline_heat_hours, bill_from_profiles, evaluate
from .config import DEFAULT, PlantConfig

PARAM_LABELS = {
    "furnace_sec_after": "Furnace SEC after (kWh/t liquid metal)",
    "leak_share_after": "Compressed-air leak share after",
    "cooling_kw_after": "Cooling power after (kW)",
    "power_factor_after": "Power factor after",
    "peak_multiplier": "Peak-band tariff multiplier",
    "adoption_factor": "Share of furnace, leak, cooling and lighting gains sustained",
}


def _evaluator(cfg: PlantConfig) -> Callable[[dict[str, float]], dict]:
    """Cache invariant baseline profiles, re-pricing them at each draw's tariff."""
    baseline = evaluate(cfg.baseline, baseline_heat_hours(cfg), cfg)
    prod, idle = baseline["_profile_prod"], baseline["_profile_idle"]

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
        varied = cfg.with_tariff(peak_multiplier=values["peak_multiplier"])
        # PF, scheduling and switch-off/interlock booleans are one-off adopted fixes.
        before = {**baseline, **bill_from_profiles(prod, idle, cfg.baseline.power_factor, varied)}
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
    output = {"draws": draws, "seed": seed, "inputs": inputs, "provenance": "modelled",
              "tariff": cfg.tariff.name, "label": f"{draws:,} of {draws:,} assumed draws",
              "basis": ("Independent triangular draws over the stated input ranges on the annual model; "
                        "percentiles describe those assumptions, not a confidence interval. PF tuning, "
                        "scheduling and switch-off/interlock are treated as adopted in every draw.")}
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
