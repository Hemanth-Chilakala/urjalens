# Stress validation v2: heat detection, log matching and waste detectives

`scripts/stress_v2.py` runs the unchanged engine functions `detect_heats`, `match_heat_log` and `run_detectives` on signals from its own seeded generator. The generator does not import `urjalens.twin` or `urjalens.cycle`, and it never passes ground truth to the engine. Scoring is also our own: heats are matched one-to-one by maximum overlap (Hungarian assignment). The engine's `score_detection` is shown only as a cross-check.

## Scope of each suite

- **Heat detection.** Synthetic furnace days covering noise (0-20%), idle readings around OFF_KW, spurious spikes, short and long dropouts, tap gaps, charging-pause length, hold power and length, melt power as a share of rating, production of 0-14 heats, and a combined stress. It measures precision, recall, merges, splits, false heats per day, and kWh, start, end and hold errors against the noise-free truth. "Recall (observable)" leaves out heats within 8 minutes of an outage longer than 5 minutes, because the engine omits those by design.
- **Log matching.** Detections come from a 1%-noise signal. Logs get timing jitter, late bias, missing entries, x10 tonnage typos, duplicates and spurious rows. It measures label accuracy, the wrong-label rate, typo flagging, and whether SEC is computed from a wrong or typo entry.
- **Detectives.** Each scenario has 34 clean history days, then one test day (Wednesday 18 Nov 2026 or Sunday 22 Nov 2026), and `run_detectives` is called for that day. The faults are off-shift compressor, night lighting, cooling overrun, idle-day cooling, long hold, low PF, a demand spike, office and fettling anomalies, air leaks, and heats moved into the evening peak. Each is labelled positive, borderline or sub-threshold against the engine's documented thresholds (the `LABEL_*` constants; drift is checked against the engine). Clean days are the placebo: any finding there is a false alarm and its claimed Rs/month is reported. Peak-melting findings are left unscored when heats sit in a peak band and no optimum is known. Overlays: 5% noise, short dropouts, a 40-minute outage inside the fault, bad logs, and 10-heat production.
- **Not covered.** Machine health, M&V, the scheduler's own optimality, real meter data, and kVAh-tariff pricing (the default tariff bills kWh).

## Acceptance targets (declared before the first run)

H1: baseline heat precision and recall at least 0.97. H2: baseline median kWh error at most 1.5%. H3: zero heats detected on clean shifts. H4: precision and recall at least 0.95 at noise up to 5%. L1: label accuracy at least 0.98 at jitter sd up to 5 minutes. L2: no SEC from a x10 typo. D1: positive-class recall at least 0.90 per detective under standard conditions. D2: clean-day false-alarm day rate at most 5% per detective. D3: no critical false alarm on a clean day. D4: median kWh error at most 10% per energy detective. E1: no harness errors.

## Peak melting: what changed on 23 Dec 2026

The first run of this test (19 Dec) found 13 of 18 injected peak-melting cases, below the 90% target. All five misses came from a limit on mould floor space that the detector assumed. That limit is gone, and the finding is now a question that adds ₹0 to every total. The results below use the changed detector on the same seed, so for this rule they are a re-run on cases we had already seen, not a fresh test. The fresh test is the [second holdout](PEAK_HOLDOUT.md). This test cannot show whether a peak-hour heat was avoidable; the holdout does.

## Reproduce (Linux, repo root)

```
python3 scripts/stress_v2.py --scale full --workers 4
python3 scripts/stress_v2.py --scale quick
python3 scripts/stress_v2.py --scale smoke --no-md --json /tmp/stress_smoke.json
```

## Results

<!-- STRESS_V2_RESULTS:BEGIN -->
Generated 2026-12-23T04:58:00+00:00 by `scripts/stress_v2.py --scale full` (seed 20261219, commit `unknown`, Python 3.12.3, numpy 2.5.5, pandas 3.1.1, scipy 1.18.1). Runtime 39 s. Full numbers: `docs/stress_v2.json`.

### Acceptance targets (declared before the first run)

| ID | Target | Value | Result |
|---|---|---|---|
| H1 | Heat detection, baseline: precision >= 0.97 and recall >= 0.97 | `{"precision": 1.0, "recall": 1.0}` | pass |
| H2 | Heat detection, baseline: median absolute kWh error <= 1.5% | `0.19260231348757123` | pass |
| H3 | Clean shifts (no heats, 1-2 min blips): zero detected heats | `0` | pass |
| H4 | Noise <= 5%: precision and recall >= 0.95 in every noise family | `{"noise_0": [1.0, 1.0], "noise_0.01": [1.0, 1.0], "noise_0.03": [1.0, 1.0], "noise_0.05": [1.0, 1.0]}` | pass |
| L1 | Log matching, jitter sd <= 5 min: label accuracy >= 0.98 | `[1.0, 1.0]` | pass |
| L2 | A x10 tonnage typo never produces a SEC value | `0` | pass |
| D1.off_shift_idle | off_shift_idle: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.compressor_leak | compressor_leak: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.cooling_after_run | cooling_after_run: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.furnace_holding | furnace_holding: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.peak_melting | peak_melting: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.power_factor | power_factor: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.max_demand | max_demand: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D1.anomaly | anomaly: positive-class recall >= 0.90 (standard conditions) | `1.0` | pass |
| D2.off_shift_idle | off_shift_idle: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.compressor_leak | compressor_leak: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.cooling_after_run | cooling_after_run: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.furnace_holding | furnace_holding: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.peak_melting | peak_melting: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.power_factor | power_factor: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.max_demand | max_demand: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D2.anomaly | anomaly: clean-day false-alarm day rate <= 5% | `0.0` | pass |
| D3 | No critical false alarm on any clean day | `0` | pass |
| D4.off_shift_idle | off_shift_idle: median absolute kWh error <= 10% on detected positive faults | `0.5538969043523543` | pass |
| D4.cooling_after_run | cooling_after_run: median absolute kWh error <= 10% on detected positive faults | `0.19883850991420834` | pass |
| D4.furnace_holding | furnace_holding: median absolute kWh error <= 10% on detected positive faults | `0.20007785088193725` | pass |
| D4.anomaly | anomaly: median absolute kWh error <= 10% on detected positive faults | `0.1275986876523838` | pass |
| E1 | No harness errors | `0` | pass |

### Heat detection (`detect_heats`), our one-to-one overlap scoring

P/R with 95% Wilson intervals. Errors are median / p95 over matched heats. kWh error is against the noise-free generated energy. The engine-score column is the engine's own `score_detection`, as a cross-check.

| Family | Scope | True | Det | Precision | Recall | Recall (observable) | Merges | Splits | False heats/day | abs kWh err % | abs start err min | abs end err min | abs hold err min | engine P/R |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline | 4-12 heats/day, 2% noise, 0-2 charging pauses of 2-7 min, sampling dips, 10-25 min tap gaps | 351 | 351 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.19 / 0.54 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| noise_0 | baseline with 0% multiplicative noise on powered minutes | 307 | 307 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.03 / 0.09 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| noise_0.01 | baseline with 1% multiplicative noise on powered minutes | 344 | 344 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.11 / 0.27 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| noise_0.03 | baseline with 3% multiplicative noise on powered minutes | 340 | 340 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.28 / 0.84 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| noise_0.05 | baseline with 5% multiplicative noise on powered minutes | 309 | 309 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.43 / 1.28 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| noise_0.1 | baseline with 10% multiplicative noise on powered minutes | 353 | 359 | 0.983 [0.964, 0.992] | 1.000 [0.989, 1.000] | 1.000 | 0 | 6 | 0.15 | 0.92 / 3.18 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.983/1.000 |
| noise_0.2 | baseline with 20% multiplicative noise on powered minutes | 305 | 351 | 0.869 [0.830, 0.900] | 1.000 [0.988, 1.000] | 1.000 | 0 | 44 | 1.15 | 2.13 / 37.58 | 0.0 / 22.0 | 0.0 / 18.0 | 0.0 / 4.8 | 0.869/1.000 |
| idle_0_35kw | furnace-off readings 0-35 kW (below OFF_KW) | 345 | 345 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.23 / 0.71 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| idle_30_55kw | furnace-off readings 30-55 kW (straddle OFF_KW = 40) | 356 | 310 | 0.813 [0.766, 0.852] | 0.708 [0.659, 0.753] | 0.708 | 157 | 165 | 1.45 | 55.13 / 263.44 | 27.5 / 656.1 | 33.0 / 572.3 | 7.0 / 24.0 | 0.829/0.722 |
| blips_1_2min | 10 spurious full-power spikes/day of 1-2 min while off | 327 | 327 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.59 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| blips_3_3min | 10 spurious full-power spikes/day of 3-3 min while off | 308 | 708 | 0.435 [0.399, 0.472] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 10.00 | 0.18 / 0.60 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.435/1.000 |
| blips_5_5min | 10 spurious full-power spikes/day of 5-5 min while off | 317 | 716 | 0.443 [0.407, 0.479] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 9.97 | 0.19 / 0.53 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.443/1.000 |
| short_dropouts_0.3pct | missing 1-5 min runs starting at 0.3% of minutes | 340 | 345 | 0.983 [0.963, 0.992] | 0.997 [0.984, 0.999] | 0.997 | 1 | 6 | 0.15 | 0.23 / 0.76 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.983/0.997 |
| short_dropouts_1pct | missing 1-5 min runs starting at 1% of minutes | 323 | 329 | 0.967 [0.941, 0.981] | 0.985 [0.964, 0.993] | 0.994 | 1 | 11 | 0.28 | 0.26 / 4.86 | 0.0 / 2.0 | 0.0 / 0.1 | 0.0 / 1.0 | 0.967/0.985 |
| long_gaps_2_per_day | two 10-40 min outages per day; recall_observable excludes heats within 8 min of one | 315 | 270 | 1.000 [0.986, 1.000] | 0.857 [0.814, 0.891] | 1.000 | 0 | 0 | 0.00 | 0.19 / 0.56 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/0.857 |
| tap_gap_3_5min | furnace-off gap between heats 3-5 min | 334 | 183 | 1.000 [0.979, 1.000] | 0.548 [0.494, 0.600] | 0.548 | 81 | 0 | 0.00 | 0.42 / 315.75 | 0.0 / 131.6 | 0.0 / 129.0 | 0.0 / 6.9 | 1.000/0.548 |
| tap_gap_5_8min | furnace-off gap between heats 5-8 min | 329 | 160 | 1.000 [0.977, 1.000] | 0.486 [0.433, 0.540] | 0.486 | 85 | 0 | 0.00 | 88.26 / 346.30 | 0.0 / 127.0 | 0.0 / 182.0 | 0.0 / 6.0 | 1.000/0.486 |
| tap_gap_9_12min | furnace-off gap between heats 9-12 min | 348 | 348 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.58 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| tap_gap_12_30min | furnace-off gap between heats 12-30 min | 297 | 297 | 1.000 [0.987, 1.000] | 1.000 [0.987, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.61 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| charge_pause_2_7min | 1-2 charging pauses of 2-7 min per heat (engine bridges <= 8 min) | 281 | 281 | 1.000 [0.987, 1.000] | 1.000 [0.987, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.19 / 0.56 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| charge_pause_8_8min | 1-2 charging pauses of 8-8 min per heat (engine bridges <= 8 min) | 331 | 331 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.61 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| charge_pause_9_12min | 1-2 charging pauses of 9-12 min per heat (engine bridges <= 8 min) | 332 | 837 | 0.397 [0.364, 0.430] | 1.000 [0.989, 1.000] | 1.000 | 0 | 332 | 12.62 | 42.86 / 63.62 | 23.0 / 53.0 | 21.0 / 52.0 | 3.5 / 12.0 | 0.397/1.000 |
| charge_pause_13_20min | 1-2 charging pauses of 13-20 min per heat (engine bridges <= 8 min) | 297 | 740 | 0.401 [0.367, 0.437] | 1.000 [0.987, 1.000] | 1.000 | 0 | 297 | 11.07 | 41.08 / 63.35 | 30.0 / 68.0 | 0.0 / 65.0 | 0.0 / 11.0 | 0.401/1.000 |
| hold_kw_120_220 | holding power 120-220 kW (OFF_KW = 40) | 324 | 324 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.52 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_kw_60_100 | holding power 60-100 kW (OFF_KW = 40) | 335 | 335 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.22 / 0.56 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_kw_41_50 | holding power 41-50 kW (OFF_KW = 40) | 338 | 338 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.55 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_kw_25_38 | holding power 25-38 kW (OFF_KW = 40) | 302 | 302 | 1.000 [0.987, 1.000] | 1.000 [0.987, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.40 / 0.98 | 0.0 / 0.0 | 7.0 / 14.0 | 7.0 / 14.0 | 1.000/1.000 |
| hold_min_1_1 | holding time 1-1 min | 311 | 311 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.21 / 0.56 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_min_2_3 | holding time 2-3 min | 320 | 320 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.18 / 0.53 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_min_5_8 | holding time 5-8 min | 325 | 325 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.55 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_min_15_25 | holding time 15-25 min | 317 | 317 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.52 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_min_40_60 | holding time 40-60 min | 286 | 286 | 1.000 [0.987, 1.000] | 1.000 [0.987, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.15 / 0.49 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| hold_min_80_100 | holding time 80-100 min | 226 | 226 | 1.000 [0.983, 1.000] | 1.000 [0.983, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.14 / 0.46 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| melt_share_0.95 | melt power 0.93-0.97 x rating (MELT_ON_SHARE 0.50, RESUME 0.75) | 348 | 348 | 1.000 [0.989, 1.000] | 1.000 [0.989, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.51 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| melt_share_0.75 | melt power 0.73-0.77 x rating (MELT_ON_SHARE 0.50, RESUME 0.75) | 309 | 437 | 0.707 [0.663, 0.748] | 1.000 [0.988, 1.000] | 1.000 | 0 | 110 | 3.20 | 0.32 / 45.42 | 0.0 / 31.0 | 0.0 / 32.0 | 0.0 / 8.0 | 0.707/1.000 |
| melt_share_0.62 | melt power 0.60-0.64 x rating (MELT_ON_SHARE 0.50, RESUME 0.75) | 310 | 604 | 0.513 [0.473, 0.553] | 1.000 [0.988, 1.000] | 1.000 | 0 | 207 | 7.35 | 25.23 / 57.02 | 0.0 / 48.6 | 0.0 / 48.6 | 0.0 / 10.0 | 0.513/1.000 |
| melt_share_0.52 | melt power 0.50-0.54 x rating (MELT_ON_SHARE 0.50, RESUME 0.75) | 294 | 578 | 0.509 [0.468, 0.549] | 1.000 [0.987, 1.000] | 1.000 | 0 | 190 | 7.10 | 22.99 / 56.65 | 0.0 / 56.3 | 0.0 / 53.3 | 0.0 / 11.0 | 0.509/1.000 |
| melt_share_0.45 | melt power 0.43-0.47 x rating (MELT_ON_SHARE 0.50, RESUME 0.75) | 274 | 0 | n/a | 0.000 [0.000, 0.014] | 0.000 | 0 | 0 | 0.00 | n/a | n/a | n/a | n/a | 0.000/0.000 |
| production_1 | 1 heats planned per day (days truncate at 23:50) | 40 | 40 | 1.000 [0.912, 1.000] | 1.000 [0.912, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.26 / 0.51 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| production_4 | 4 heats planned per day (days truncate at 23:50) | 160 | 160 | 1.000 [0.977, 1.000] | 1.000 [0.977, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.21 / 0.54 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| production_8 | 8 heats planned per day (days truncate at 23:50) | 320 | 320 | 1.000 [0.988, 1.000] | 1.000 [0.988, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.20 / 0.52 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| production_12 | 12 heats planned per day (days truncate at 23:50) | 480 | 480 | 1.000 [0.992, 1.000] | 1.000 [0.992, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.19 / 0.57 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| production_14 | 14 heats planned per day (days truncate at 23:50) | 516 | 516 | 1.000 [0.993, 1.000] | 1.000 [0.993, 1.000] | 1.000 | 0 | 0 | 0.00 | 0.21 / 0.57 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 1.000/1.000 |
| clean_shift_no_heats | no heats; idle 0-35 kW and 6 blips/day of 1-2 min: every detection is a false heat | 0 | 0 | n/a | n/a | n/a | 0 | 0 | 0.00 | n/a | n/a | n/a | n/a | 1.000/1.000 |
| combined_stress | 5% noise, idle 0-30 kW, 4 blips/day (1-2 min), 0.3% short dropouts, one 10-40 min outage/day | 303 | 285 | 0.989 [0.970, 0.996] | 0.931 [0.896, 0.954] | 1.000 | 0 | 3 | 0.07 | 0.61 / 1.79 | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.989/0.931 |

### Operator-log matching (`match_heat_log`)

Detections come from a 1%-noise signal, so this isolates matching. Label accuracy counts detected heats whose true heat was logged and that received their own heat number. Wrong-label rate is the share of labelled heats carrying another heat's number.

| Family | Scope | True heats | Log rows | Correct | Wrong | Unassigned (log existed) | Label accuracy | Wrong-label rate | Typos flagged | Typo SEC computed | Wrong labels with SEC | abs SEC err % (correct) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| jitter_sd2 | log time = tap +/- N(0, 2 min); no other errors | 388 | 388 | 388 | 0 | 0 | 1.000 [0.990, 1.000] | 0.000 | 0/0 | 0 | 0 | 0.10 / 0.28 |
| jitter_sd5 | log time jitter sd 5 min | 390 | 390 | 390 | 0 | 0 | 1.000 [0.990, 1.000] | 0.000 | 0/0 | 0 | 0 | 0.10 / 0.29 |
| jitter_sd10 | log time jitter sd 10 min | 389 | 389 | 370 | 0 | 19 | 0.951 [0.925, 0.969] | 0.000 | 0/0 | 0 | 0 | 0.11 / 0.32 |
| jitter_sd15 | log time jitter sd 15 min (tolerance is 20 min) | 411 | 411 | 319 | 0 | 92 | 0.776 [0.733, 0.814] | 0.000 | 0/0 | 0 | 0 | 0.10 / 0.29 |
| late_bias_12 | logs 12 min late on average, sd 3 | 407 | 407 | 405 | 0 | 2 | 0.995 [0.982, 0.999] | 0.000 | 0/0 | 0 | 0 | 0.10 / 0.28 |
| late_bias_25 | logs 25 min late on average, sd 3 (beyond tolerance) | 395 | 395 | 20 | 0 | 375 | 0.051 [0.033, 0.077] | 0.000 | 0/0 | 0 | 0 | 0.07 / 0.20 |
| messy | sd 5; 5% missing, 5% x10 typos, 3% duplicates, 3% spurious | 406 | 404 | 382 | 4 | 0 | 0.990 [0.974, 0.996] | 0.010 | 23/23 | 0 | 4 | 0.10 / 0.31 |
| very_messy | sd 8; 15% missing, 10% typos, 10% duplicates, 10% spurious | 406 | 431 | 344 | 5 | 7 | 0.966 [0.942, 0.981] | 0.014 | 30/30 | 0 | 5 | 0.09 / 0.30 |

### Waste detectives (`run_detectives`, one test day after 34 clean history days)

585 scenarios, 0 harness errors. Standard conditions: 2% meter noise, no dropouts, normal logs, 5 heats inside 10:00-18:00.

| Detective | Positive recall (standard) | Borderline detected | Sub-threshold detected | Precision (all scenarios) | Match | False alarm | Cross-rule | Unscored |
|---|---|---|---|---|---|---|---|---|
| off_shift_idle | 36/36 = 1.000 [0.904, 1.000] | 12/12 | 0/30 | 1.000 [0.953, 1.000] | 78 | 0 | 0 | 0 |
| compressor_leak | 6/6 = 1.000 [0.610, 1.000] | 5/9 | 0/3 | 1.000 [0.871, 1.000] | 26 | 0 | 0 | 0 |
| cooling_after_run | 12/12 = 1.000 [0.758, 1.000] | 3/3 | 0/9 | 0.482 [0.357, 0.610] | 27 | 29 | 0 | 0 |
| furnace_holding | 12/12 = 1.000 [0.758, 1.000] | 3/3 | 0/6 | 1.000 [0.875, 1.000] | 27 | 0 | 0 | 0 |
| peak_melting | 18/18 = 1.000 [0.824, 1.000] | 0/0 | 0/0 | 1.000 [0.875, 1.000] | 27 | 0 | 0 | 67 |
| power_factor | 27/27 = 1.000 [0.875, 1.000] | 9/18 | 0/27 | 1.000 [0.930, 1.000] | 51 | 0 | 0 | 0 |
| max_demand | 9/9 = 1.000 [0.701, 1.000] | 3/3 | 0/6 | 1.000 [0.862, 1.000] | 24 | 0 | 0 | 0 |
| anomaly | 18/18 = 1.000 [0.824, 1.000] | 6/9 | 0/33 | 1.000 [0.910, 1.000] | 39 | 0 | 21 | 0 |

#### Positive-class recall under stress overlays

| Overlay | off_shift_idle | compressor_leak | cooling_after_run | furnace_holding | peak_melting | power_factor | max_demand | anomaly |
|---|---|---|---|---|---|---|---|---|
| bad_logs | 6/6 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| high_production_n10 | 6/6 | 3/3 | 3/3 | 3/3 | - | 3/3 | 3/3 | 3/3 |
| long_gap_in_fault | 6/6 | 3/3 | 0/3 | 0/3 | 0/3 | 3/3 | 0/3 | 3/3 |
| noise_5pct | 6/6 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| short_dropouts | 6/6 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| standard | 36/36 | 6/6 | 12/12 | 12/12 | 18/18 | 27/27 | 9/9 | 18/18 |

#### Clean days (placebo: nothing injected)

144 clean days; 0 had at least one false alarm; 0 false alarms in total; opportunity Rs/month claimed by false alarms: 0; risk Rs/month: 0; unscored peak findings (heats in peak, no known optimum): 32.

| Detective | False alarms | Days with one | Day rate | Rs/month claimed | Critical | Example conditions |
|---|---|---|---|---|---|---|
| off_shift_idle | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| compressor_leak | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| cooling_after_run | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| furnace_holding | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| peak_melting | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| power_factor | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| max_demand | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |
| anomaly | 0 | 0 | 0.000 [0.000, 0.026] | 0 | 0 | - |

| Condition | Value | Days | Days with false alarm | False alarms | Unscored peak |
|---|---|---|---|---|---|
| production | n10 | 24 | 0 | 0 | 16 |
| production | n3 | 24 | 0 | 0 | 0 |
| production | n5 | 24 | 0 | 0 | 0 |
| production | n8 | 24 | 0 | 0 | 16 |
| production | sunday | 24 | 0 | 0 | 0 |
| production | weekday_holiday | 24 | 0 | 0 | 0 |
| noise | 0.02 | 72 | 0 | 0 | 16 |
| noise | 0.05 | 72 | 0 | 0 | 16 |
| dropout | long_random | 48 | 0 | 0 | 0 |
| dropout | none | 48 | 0 | 0 | 16 |
| dropout | short | 48 | 0 | 0 | 16 |

#### Sensitivity (standard conditions)

| Family | Setting | Truth class | Detected |
|---|---|---|---|
| anomaly_fettling_shift | delta10 / dur20 | sub_threshold | 0/3 |
| anomaly_fettling_shift | delta10 / dur60 | sub_threshold | 0/3 |
| anomaly_fettling_shift | delta25 / dur20 | sub_threshold | 0/3 |
| anomaly_fettling_shift | delta25 / dur60 | borderline | 0/3 |
| anomaly_fettling_shift | delta40 / dur20 | sub_threshold | 0/3 |
| anomaly_fettling_shift | delta40 / dur60 | positive | 3/3 |
| anomaly_fettling_shift | delta80 / dur20 | sub_threshold | 0/3 |
| anomaly_fettling_shift | delta80 / dur60 | positive | 3/3 |
| anomaly_office_night | delta10 / dur120 | positive | 3/3 |
| anomaly_office_night | delta10 / dur20 | sub_threshold | 0/3 |
| anomaly_office_night | delta10 / dur45 | positive | 3/3 |
| anomaly_office_night | delta30 / dur120 | positive | 3/3 |
| anomaly_office_night | delta30 / dur20 | sub_threshold | 0/3 |
| anomaly_office_night | delta30 / dur45 | positive | 3/3 |
| anomaly_office_night | delta3 / dur120 | sub_threshold | 0/3 |
| anomaly_office_night | delta3 / dur20 | sub_threshold | 0/3 |
| anomaly_office_night | delta3 / dur45 | sub_threshold | 0/3 |
| anomaly_office_night | delta6 / dur120 | borderline | 3/3 |
| anomaly_office_night | delta6 / dur20 | sub_threshold | 0/3 |
| anomaly_office_night | delta6 / dur45 | borderline | 3/3 |
| compressor_leak | leak0.1 | sub_threshold | 0/3 |
| compressor_leak | leak0.15 | borderline | 2/3 |
| compressor_leak | leak0.18 | borderline | 1/3 |
| compressor_leak | leak0.22 | borderline | 2/3 |
| compressor_leak | leak0.3 | positive | 3/3 |
| compressor_leak | leak0.4 | positive | 3/3 |
| cooling_idle_day | sunday / dur120 | positive | 3/3 |
| cooling_idle_day | sunday / dur20 | sub_threshold | 0/3 |
| cooling_idle_day | sunday / dur600 | positive | 3/3 |
| cooling_overrun | extra10 | sub_threshold | 0/3 |
| cooling_overrun | extra180 | positive | 3/3 |
| cooling_overrun | extra20 | sub_threshold | 0/3 |
| cooling_overrun | extra35 | borderline | 3/3 |
| cooling_overrun | extra60 | positive | 3/3 |
| demand_spike | share0.86 | sub_threshold | 0/3 |
| demand_spike | share0.89 | sub_threshold | 0/3 |
| demand_spike | share0.91 | borderline | 3/3 |
| demand_spike | share0.93 | positive | 3/3 |
| demand_spike | share0.96 | positive | 3/3 |
| demand_spike | share1 | positive | 3/3 |
| long_hold | hold10 | sub_threshold | 0/3 |
| long_hold | hold14 | sub_threshold | 0/3 |
| long_hold | hold18 | borderline | 3/3 |
| long_hold | hold22 | positive | 3/3 |
| long_hold | hold30 | positive | 3/3 |
| long_hold | hold45 | positive | 3/3 |
| long_hold | hold60 | positive | 3/3 |
| low_pf | pf0.92 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.92 / dur120 | positive | 3/3 |
| low_pf | pf0.92 / dur30 | positive | 3/3 |
| low_pf | pf0.92 / dur480 | positive | 3/3 |
| low_pf | pf0.94 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.94 / dur120 | positive | 3/3 |
| low_pf | pf0.94 / dur30 | positive | 3/3 |
| low_pf | pf0.94 / dur480 | positive | 3/3 |
| low_pf | pf0.955 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.955 / dur120 | borderline | 3/3 |
| low_pf | pf0.955 / dur30 | borderline | 3/3 |
| low_pf | pf0.955 / dur480 | borderline | 3/3 |
| low_pf | pf0.95 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.95 / dur120 | positive | 3/3 |
| low_pf | pf0.95 / dur30 | positive | 3/3 |
| low_pf | pf0.95 / dur480 | positive | 3/3 |
| low_pf | pf0.96 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.96 / dur120 | borderline | 0/3 |
| low_pf | pf0.96 / dur30 | borderline | 0/3 |
| low_pf | pf0.96 / dur480 | borderline | 0/3 |
| low_pf | pf0.97 / dur10 | sub_threshold | 0/3 |
| low_pf | pf0.97 / dur120 | sub_threshold | 0/3 |
| low_pf | pf0.97 / dur30 | sub_threshold | 0/3 |
| low_pf | pf0.97 / dur480 | sub_threshold | 0/3 |
| night_lighting | delta10 / dur180 | positive | 3/3 |
| night_lighting | delta10 / dur20 | sub_threshold | 0/3 |
| night_lighting | delta10 / dur45 | positive | 3/3 |
| night_lighting | delta1 / dur180 | sub_threshold | 0/3 |
| night_lighting | delta1 / dur20 | sub_threshold | 0/3 |
| night_lighting | delta1 / dur45 | sub_threshold | 0/3 |
| night_lighting | delta2.5 / dur180 | borderline | 3/3 |
| night_lighting | delta2.5 / dur20 | sub_threshold | 0/3 |
| night_lighting | delta2.5 / dur45 | borderline | 3/3 |
| night_lighting | delta4 / dur180 | positive | 3/3 |
| night_lighting | delta4 / dur20 | sub_threshold | 0/3 |
| night_lighting | delta4 / dur45 | positive | 3/3 |
| offshift_compressor | start0 / dur10 | sub_threshold | 0/3 |
| offshift_compressor | start0 / dur20 | sub_threshold | 0/3 |
| offshift_compressor | start0 / dur240 | positive | 3/3 |
| offshift_compressor | start0 / dur30 | borderline | 3/3 |
| offshift_compressor | start0 / dur360 | positive | 3/3 |
| offshift_compressor | start0 / dur45 | positive | 3/3 |
| offshift_compressor | start0 / dur90 | positive | 3/3 |
| offshift_compressor | start1320 / dur10 | sub_threshold | 0/3 |
| offshift_compressor | start1320 / dur120 | positive | 3/3 |
| offshift_compressor | start1320 / dur20 | sub_threshold | 0/3 |
| offshift_compressor | start1320 / dur30 | borderline | 3/3 |
| offshift_compressor | start1320 / dur45 | positive | 3/3 |
| offshift_compressor | start1320 / dur90 | positive | 3/3 |
| offshift_compressor_sunday | dur1440 | positive | 3/3 |
| peak_melting | n4 / k1 | positive | 3/3 |
| peak_melting | n4 / k2 | positive | 3/3 |
| peak_melting | n4 / k3 | positive | 3/3 |
| peak_melting | n5 / k1 | positive | 3/3 |
| peak_melting | n5 / k2 | positive | 3/3 |
| peak_melting | n5 / k3 | positive | 3/3 |

#### Pricing against injected truth (detected positive faults, median / p95)

| Detective | abs kWh err % | signed kWh err % | abs Rs err % | signed Rs err % |
|---|---|---|---|---|
| off_shift_idle | 0.55 / 20.85 | 0.18 / 3.05 | 0.55 / 20.85 | 0.18 / 3.05 |
| compressor_leak | n/a | n/a | n/a | n/a |
| cooling_after_run | 0.20 / 0.75 | -0.04 / 0.69 | 0.20 / 0.75 | -0.04 / 0.69 |
| furnace_holding | 0.20 / 0.74 | 0.01 / 0.65 | 0.20 / 0.74 | 0.01 / 0.65 |
| peak_melting | n/a | n/a | 0.20 / 0.61 | -0.11 / 0.52 |
| power_factor | n/a | n/a | n/a | n/a |
| max_demand | n/a | n/a | n/a | n/a |
| anomaly | 0.13 / 37.39 | -0.03 / 0.55 | 0.13 / 37.39 | -0.03 / 0.55 |

Leak share estimate error (percentage points, median / p95): -2.45 / 6.25. Demand-block kVA error vs target (median / p95): 4.60 / 18.77.

#### Cross-rule findings (another rule fired on an injected fault)

| Detective | Channel | Injected fault | Count | Rs/month sum |
|---|---|---|---|---|
| anomaly | lighting | night_lighting | 21 | 4125 |

#### False alarms on fault days (not linked to the injected fault)

| Scenario family | Detective | Channel | Count |
|---|---|---|---|
| peak_melting | cooling_after_run | cooling | 29 |

Test-day heat detection inside the detective runs: 2751 matched of 2880 true, 2 false, 91 merges, 2 splits. `run_detectives` seconds per call (median / p95): 0.15 / 0.72.

### Measured gaps

- No declared target failed in this run.
- Overlay `long_gap_in_fault`: cooling_after_run positive recall 0/3.
- Overlay `long_gap_in_fault`: furnace_holding positive recall 0/3.
- Overlay `long_gap_in_fault`: peak_melting positive recall 0/3.
- Overlay `long_gap_in_fault`: max_demand positive recall 0/3.

<!-- STRESS_V2_RESULTS:END -->
