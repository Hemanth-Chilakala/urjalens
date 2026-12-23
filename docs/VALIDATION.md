# UrjaLens validation report

**Simulated Coimbatore iron foundry.** All foundry operating data comes from the digital twin; no plant has run UrjaLens. The only measured data is the public Korean steel-plant dataset in section 1.

| Field | Value |
| --- | --- |
| Demo clock | 2026-11-28 20:05 IST (mode `frozen`, DEMO_AT `2026-11-28T20:05:00+05:30`) |
| Data revision | `r502ded340c05e57` |
| App version | 0.2.0 |
| Git commit | `unknown` |
| Dataset | `twin-v1`, 172,565 one-minute rows before the clock, 2026-08-01 to 2026-11-28 |
| Session | `demo-37d8d055b30e18abd3381a15` (opened with POST /api/demo/session before any optimise or simulate call) |
| Generator | `python scripts/validation_report.py` against the running API; every number below is an API field |

Provenance labels: **measured** (real meter data), **simulated** (digital twin), **modelled** (annual model, scheduler) and **assumption** (configuration).

## Headline numbers

| Quantity | Value | Basis |
| --- | --- | --- |
| Avoided electricity on the twin | 17,546 kWh over 16 usable reporting days (8.7% of the adjusted baseline) | Counts 12 of 25 production days and 4 of 4 idle days (25.0% idle vs 13.8% in the reporting period). On production days alone: 5.9%. 90% regression-only range 17,007–18,086 kWh (±540 kWh, ±3.1%); simulated |
| Value of that electricity | ₹1,44,361 over 16 usable days | each day's TN energy rate; no rupee band; simulated |
| 30-day equivalent (run-rate) | ₹2,70,676 per 30 days; ₹31.8 lakh/yr | per usable day × 30 (unweighted); annualised: Calendar-weighted: 300 production + 65 idle days/yr (17.8% idle, plant calendar mix) |
| Conservative sensitivity | ₹1,44,361 per month (-47%) | excluded days earn nothing |
| Site specific energy | 1,385 kWh/t good (5.7% better) | All 12 eligible reporting production days vs 33 baseline (1,469 kWh/t, ratio of sums). Last 7 full production days: 1,383 kWh/t (5.9% better). |
| Lead heat | Heat 20261128-02: hold 36 min vs 7 min practice; 924 kWh, 625 kWh/t vs FG260 practice target 600; Rs 455 of holding excess on this heat, about Rs 2,367/month for the cause if it recurs. | In this scenario the twin injected a mould delay; the supervisor checks the cause. |
| Next-day scheduler saving | ₹1,088/day | No heat start moves out of the peak; 580 kWh of furnace energy leaves the peak band (0.64 heat-equivalents of 905.3 kWh) x Rs 7.50 x 25% = Rs 1,088/day |
| Yearly bill saving, middle estimate | ₹29.8 lakh/yr (5.5% of the bill); P10 to P90 ₹27.8 lakh to ₹31.7 lakh | payback all-in 13.2 months (P10 to P90 12.4 months to 14.2 months); lets fixes slip and leaks come back; modelled |
| The same if every fix is kept up | ₹33.7 lakh/yr (6.1% of the bill), 386,958 kWh, 261 t CO₂ | payback all-in 11.6 months; Full kit + savings bundle 5.5 months |
| Open actions (24 h) | ₹23,404/month: 4 opportunity root causes, 1 risk, 1 Rs 0 information item | risk ₹70,917 reported separately, never added |
| Pro (twin run-rate) | payback 12.1 months all-in, 5.7 months on kit + savings bundle | conservative: 23.1 months / 10.8 months |
| Zero (twin run-rate) | ₹15.0 lakh principal, ₹81,203/month, recovery 18.5 months | 20% shortfall: 23.1 months; conservative + 20% shortfall: 43.3 months |
| Carbon worksheet, SG500-7 | 2.172 t CO₂/t good (CBAM embedded 1.017) | Last 30 full days: 29 Oct 2026 00:00 to 28 Nov 2026 00:00 IST (end exclusive) |
| Tests | 1688/1688 passed in a recorded internal run (2026-12-23 05:24 UTC, commit 5f69a02) | engine + API + bot suites |

## 1. Real meter data: UCI steel plant (measured)

DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 (`data/public/uci_steel_industry/`). It is not a foundry and has no production log, so it tests the meter analytics, not UrjaLens savings.

| Check | Result |
| --- | --- |
| Energy-weighted billing power factor | 0.809 |
| PF counterfactual on the TN tiers (not a charge paid) | PF 0.809: 9.1 points below 0.90 x 1.5% = 13.62% of consumption charges (T.O. 7 of 2026 para 3.1.1.6 tiers); share 13.62% of energy charges; ₹10.30 lakh/yr |
| Share of energy in the TN peak bands (06–10, 18–22), as a counterfactual | 36.0% |
| Night idle base load (median) | 12.8 kW |
| Load factor | 17.4% |
| M&V regression features | weekday, Maximum_Load_minutes |
| Training CV(RMSE), in-sample / NMBE / R² | 37.9% / 0.0% / 0.574 |
| Chronological holdout (out-of-sample CV / bias) | 27.95% / -7.16% (270 train / 95 test days) |
| Prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE within ±10%) | **not met** |

No production variable was available in the dataset, so the daily model uses weekday and load-type minutes only; without production data the Korean fit missed our criterion. Tonnes tapped per heat is the production driver UrjaLens collects through the WhatsApp heat log.

## 2. Heat detection against twin ground truth (simulated)

UrjaLens detects heats from furnace power (hysteresis: off → melt → hold → off) and matches them to the operator log by tap time.

| Metric | Value |
| --- | --- |
| Ground-truth heats / detected | 1,211 / 1,212 |
| Precision / recall / F1 | 99.7% / 99.8% / 0.997 |
| Median / p95 absolute heat-energy error | 0.06% / 0.23% |
| Median absolute start and hold-time error | 0 min / 0 min |

3 missed and 4 extra detections are boundary cases (back-to-back heats read as one, or a long charging pause read as two). This is a test on the twin, not on an unseen plant.

## 3. Waste detectives (simulated)

| Injected event | Events | Detected |
| --- | --- | --- |
| Compressor left on over a Sunday | 1 | 1 |
| Compressed-air leaks (electrical proxy) | 1 | 1 |
| Heats pushed into a peak band | 1 | 1 |
| Long furnace holding | 2 | 2 |
| APFC stage failure (low PF) | 4 | 4 |
| Compressor not isolated overnight | 4 | 4 |
| Unscheduled auxiliary load | 1 | 1 |
| Cooling interlock bypassed overnight | 1 | 1 |
| 15-min demand spike near contract demand | 1 | 1 |

| Window | Open opportunity total | Counts | Risk (separate) |
| --- | --- | --- | --- |
| 24 h | ₹23,404/month | 4 opportunity root causes, 1 risk, 1 Rs 0 information item | ₹70,917 |
| 30 d | ₹23,671/month | 5 opportunity root causes, 1 risk, 1 Rs 0 information item, 1 question to confirm | ₹70,917 |

One card per root cause; each card's Rs/month is the latest occurrence's trailing 28-day estimate, so the 24 h and 30 d views show the same price. The open total adds distinct opportunity root causes with a positive estimate; risks (e.g. a demand spike) and Rs 0 information items are counted separately and never added. Heats in peak hours are a question to confirm: to_confirm_rs is that day's amount and is in no total. The false-alarm rate per clean shift is not yet scored; several event types have a single example.

**Lead heat (Overview card).** Heat 20261128-02: hold 36 min vs 7 min practice; 924 kWh, 625 kWh/t vs FG260 practice target 600; Rs 455 of holding excess on this heat, about Rs 2,367/month for the cause if it recurs. Hold 08:07–08:43; excess windows 08:14–08:43 (48.6 kWh). In this scenario the twin injected a mould delay; the supervisor checks the cause.

## 4. Savings estimated on the twin (simulated)

Whole-facility daily regression in the style of IPMVP Option C. Baseline 2026-08-01 to 2026-09-29; reporting 2026-11-01 to 2026-11-27. Production-adjusted on the twin, with the same assumed yield.

| Item | Value |
| --- | --- |
| Model | kWh/day = 1,645 + 618.3 × liquid_t + 4,107.0 × production_day |
| Baseline days n / effective n′ (lag-1 ρ, calendar-adjacent days) | 42 / 33.4 (ρ 0.113, 28 pairs) |
| VIF of the selected drivers | liquid_t 29.4, production_day 29.4 (liquid tonnes and the production-day flag are structurally collinear: idle days have zero tonnes) |
| R² / training CV(RMSE) / NMBE | 0.9999 / 0.43% / -0.00% |
| Chronological holdout on the baseline | out-of-sample CV 0.57%, bias 0.04% (32 train / 10 test days) |
| Usable reporting days | 16 |
| Avoided electricity | 17,546 kWh (8.69% of the adjusted baseline); production days only 5.86% (11,455 kWh, ₹95,530) |
| 90% regression-only band (kWh only) | ±540 kWh (±3.07%); range 17,007–18,086 kWh |
| Data-quality exclusions | 39 days excluded by meter or heat-data checks (13 in reporting) — by phase baseline 18, adoption 8, reporting 13; by reason heat_log_gap 37, meter_coverage 2 |

**Money basis (R2-D6).** Measured: the estimated value of avoided electricity summed over the usable reporting days, at each day's energy rate. Run-rate: that value per usable day x 30 (unweighted 30-day equivalent of the retained sample). Annualised: mean avoided value per retained production day and per retained idle day, weighted by the plant calendar (production and idle days per year) instead of the retained sample mix. Conservative sensitivity: excluded days earn nothing (the usable-day sum treated as a month). The 90% band applies to avoided kWh only.

| Quantity | ₹ | kWh | Definition |
| --- | --- | --- | --- |
| Measured | ₹1,44,361 | 17,546 | Rs 144,361 over 16 usable reporting days |
| 30-day equivalent (run-rate) | ₹2,70,676 | 32,900 | Rs 144,361 / 16 usable days x 30 = Rs 270,676 |
| Annualised (calendar-weighted) | ₹31,81,750 | 385,357 | Calendar-weighted: 300 production + 65 idle days/yr (17.8% idle, plant calendar mix) |
| Annualised (unweighted sample) | ₹32,93,225 | 400,277 | Unweighted 30-day equivalent x 365/30 |
| Conservative sensitivity, per month | ₹1,44,361 | — | Conservative sensitivity: excluded days earn nothing (the 16-day sum treated as a month) |
| Conservative sensitivity, annualised | ₹17,56,386 | — | -46.7% against the run-rate |

The 90% band is on avoided kWh only (absolute, relative and range); rupees carry no relative band because daily rates vary. Zero invoices its share of the estimated saving on usable days only: days excluded by the meter or heat-data checks are not invoiced.

**Twin phase statistics** (per production day; good tonnes at an assumed 65% yield, not measured):

| Phase | Calendar days | Eligible days | Idle (eligible) | Excluded | Eligible prod. days | Heats/day | Liquid t/day | Good t/day | Starts before 06:00 | Ends after 22:00 | Mean hold | Heats over 75 min |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 60 | 42 | 9 | 18 | 33 | 11.79 | 17.10 | 11.11 | 30 | 18 | 16.2 min | 188 |
| adoption | 30 | 22 | 4 | 8 | 18 | 11.50 | 16.73 | 10.87 | 9 | 0 | 12.6 min | 68 |
| reporting | 29 | 16 | 4 | 13 | 12 | 11.75 | 17.03 | 11.07 | 0 | 0 | 7.7 min | 8 |

Production-adjusted on the twin, with the same assumed yield. Rule for the last column: power-on minutes + mean tap 6 min > nominal cycle 75 min.

**Uncounted reporting days** (missing weights or unresolved incomer minutes):

| Date | Reason | Unresolved min | Missing heats | Action |
| --- | --- | --- | --- | --- |
| 2026-11-26 | 37 unresolved incomer minutes after short-gap interpolation | 37 | — | 37 incomer minutes missing on 26 Nov; this day cannot be counted until a cumulative register reconciles it. |
| 2026-11-25 | 1 of 12 heats has no accepted weight | 0 | 20261125-02 (07:19) | 12 heat signatures detected on 25 Nov vs 11 log entries (20261125-02). Check the signatures against the pour log first before entering any weight. |
| 2026-11-24 | 1 of 10 heats has no accepted weight | 0 | 20261124-10 (17:26) | 1 heat on 24 Nov has no weight (20261124-10). Enter its real weight in the plant log for 24 Nov. This demo does not save entries. |
| 2026-11-23 | 1 of 13 heats has no accepted weight | 0 | 20261123-04 (09:37) | 13 heat signatures detected on 23 Nov vs 12 log entries (20261123-04). Check the signatures against the pour log first before entering any weight. |
| 2026-11-21 | 1 of 12 heats has no accepted weight | 0 | 20261121-05 (11:08) | 12 heat signatures detected on 21 Nov vs 11 log entries (20261121-05). Check the signatures against the pour log first before entering any weight. |
| 2026-11-16 | 2 of 13 heats have no accepted weight | 0 | 20261116-02 (07:19), 20261116-12 (19:50) | 13 heat signatures detected on 16 Nov vs 12 log entries (20261116-02, 20261116-12). Check the two signatures against the pour log first before entering any weight. |
| 2026-11-10 | 1 of 12 heats has no accepted weight | 0 | 20261110-08 (14:53) | 12 heat signatures detected on 10 Nov vs 11 log entries (20261110-08). Check the signatures against the pour log first before entering any weight. |
| 2026-11-09 | 1 of 14 heats has no accepted weight | 0 | 20261109-07 (13:14) | On 9 Nov: 14 detected heat signatures vs 13 pour-log entries; 20261109-08 shows 83 kWh/t (implausibly low). Check the two signatures (20261109-07, 20261109-08) against the pour log before entering any weight. |
| 2026-11-07 | 3 of 12 heats have no accepted weight | 0 | 20261107-01 (06:00), 20261107-07 (13:37), 20261107-11 (18:38) | 12 heat signatures detected on 7 Nov vs 10 log entries (20261107-01, 20261107-07, 20261107-11). Check the signatures against the pour log first before entering any weight. |
| 2026-11-04 | 1 of 11 heats has no accepted weight | 0 | 20261104-06 (12:20) | 1 heat on 4 Nov has no weight (20261104-06). Enter its real weight in the plant log for 4 Nov. This demo does not save entries. |
| 2026-11-02 | 1 of 12 heats has no accepted weight | 0 | 20261102-03 (08:39) | 12 heat signatures detected on 2 Nov vs 11 log entries (20261102-03). Check the signatures against the pour log first before entering any weight. |
| 2026-10-31 | 1 of 12 heats has no accepted weight | 0 | 20261031-12 (19:54) | 12 heat signatures detected on 31 Oct vs 11 log entries (20261031-12). Check the signatures against the pour log first before entering any weight. |
| 2026-10-30 | 1 of 13 heats has no accepted weight | 0 | 20261030-05 (10:52) | 13 heat signatures detected on 30 Oct vs 12 log entries (20261030-05). Check the signatures against the pour log first before entering any weight. |

The count of left-out days changed from the 19 Dec 2026 figures because the simulated heat log was drawn again, not because detection got worse. The rule for leaving a day out did not change.

Sub-meter engineering estimates (per 30 days, not additive to the whole-facility estimate):

| Channel | kWh / 30 days | ₹ / 30 days | Normalisation |
| --- | --- | --- | --- |
| furnace | 4,781 | ₹35,856 | (baseline 614.3 - reporting 601.8 furnace kWh/t liquid) x 383.2 t liquid per 30 days |
| compressor | 13,150 | ₹98,625 | Mean kWh per day by day type, weighted by the reporting mix: production days 1,062 -> 679 kWh/day; non-production days 605 -> 0 kWh/day |
| cooling | 12,668 | ₹95,010 | Mean kWh per day by day type, weighted by the reporting mix: production days 720 -> 397 kWh/day; non-production days 720 -> 0 kWh/day |
| lighting | 2,517 | ₹18,879 | Mean kWh per day by day type, weighted by the reporting mix: production days 496 -> 440 kWh/day; non-production days 288 -> 120 kWh/day |

### Reconciliation with the annual model (TN tariff, per 30 days)

| Per 30 days | Annual model (base case) | Estimated on the twin |
| --- | --- | --- |
| Energy saved, all | 31,805 kWh | 32,900 kWh (103%) |
| of which operational measures | 31,361 kWh | (105% of operational) |
| of which cooling that moves with the heat plan | 444 kWh | included in the twin total |
| Value of energy measures | ₹2,47,313 | ₹2,70,676 |
| ToD-aware heat scheduling | ₹29,755 | Not a kWh saving: Bill ToD split: peak-band share of kWh, before vs after (peak energy share tile). |
| Power-factor (APFC) tuning | ₹0 | Not a kWh saving: Monthly bill: average PF against the tariff's 0.90 penalty threshold. |

Period convention: per 30 days (annual model x 30/365; twin per usable day x 30). The annual model is the TN-tariff scenario at full, sustained adoption. The twin's reporting period keeps realistic slippage (the compressor is left on about one night in ten, holding time still varies), so the whole-facility estimate is below the model. ToD shifting and PF correction change the bill rather than the kWh, so they are checked from the tariff bands and the bill, not by this regression. Scheduling also moves the cooling run window: on the TN plan that is 5,400 kWh/yr (444 kWh per 30 days), counted under scheduling, not cooling (in the legacy Round-1 reproduction it was 21,600 kWh/yr).

## 5. Heat scheduler (modelled)

Mixed-integer programme (scipy / HiGHS) on 5-minute slots with mould-readiness, floor-buffer, power-supply and per-slot contract-demand constraints (contract demand × assumed PF 0.985 = 1,871.5 kW). Heat cycle: p75 71.0 min rounded up to 15 x 5 min = 75 min; per-slot kW 1,160, 1,160, 1,160, 1,160, 1,160, 1,160, 1,160, 1,160, 1,083, 100, 100, 100, 100, 100, 0 (905.3 kWh per heat). Mould supply 0.75 sets/h, an assumption independent of the heat count (0.75 = 12 heats over the 16-hour shift).

The reference is the tariff-blind feasible plan nearest the usual start hours, under the same constraints; the plant's usual start hours alone are not a valid plan: Heat at 21:00 does not finish inside the shift; 9 heats start before the furnace is free (cycle 75 min), first at 08:00; Floor buffer exceeded at 07:20–08:10, 08:40–09:10, 10:00–10:10 (up to 5.88 sets vs 5).

| Next production day | Value |
| --- | --- |
| Day | Mon 30 Nov (rolled from 2026-11-29, a non-production day) |
| Heats / reference plan | 12 / feasible |
| Solver status / time | optimal / 663 ms |
| Plan id | `da7f6e002323992e` (expires 2026-11-30T06:00:00+05:30) |
| Saving vs the reference | ₹1,087.50/day (₹3.26 lakh/yr at 300 days) |
| Arithmetic (napkin) | No heat start moves out of the peak; 580 kWh of furnace energy leaves the peak band (0.64 heat-equivalents of 905.3 kWh) x Rs 7.50 x 25% = Rs 1,088/day |

**Sensitivity** (₹/day against each case's own feasible reference, one input changed at a time; static after-practice base-load forecast; day 2026-11-30, computed once and cached, 8.5 s):

| Case | Status | ₹/day | Peak kWh moved | Mould sets/h | Note |
| --- | --- | --- | --- | --- | --- |
| Default (p75 rounded up) | optimal | ₹1,088 | 580.0 | 0.750 |  |
| Cycle 70 min | optimal | ₹1,682 | 896.9 | 0.750 |  |
| Cycle 75 min | optimal | ₹1,088 | 580.0 | 0.750 |  |
| Cycle 80 min | optimal | ₹0 | 0.0 | 0.750 |  |
| 10 heats, mould supply fixed | infeasible | — | — | 0.750 | Infeasible: No plan near the usual start hours satisfies the shift, mould, buffer and contract-demand limits |
| 11 heats, mould supply fixed | optimal | ₹1,088 | 580.0 | 0.750 |  |
| 12 heats, mould supply fixed | optimal | ₹1,088 | 580.0 | 0.750 |  |
| 13 heats, mould supply fixed | infeasible | — | — | 0.750 | Infeasible: No plan near the usual start hours satisfies the shift, mould, buffer and contract-demand limits |
| 10 heats, mould supply matched to count | optimal | ₹3,545 | 1,890.5 | 0.625 | Mould supply n/16 sets/h (changes with the count) |
| 11 heats, mould supply matched to count | optimal | ₹2,604 | 1,388.6 | 0.688 | Mould supply n/16 sets/h (changes with the count) |
| 12 heats, mould supply matched to count | optimal | ₹1,088 | 580.0 | 0.750 | Mould supply n/16 sets/h (changes with the count) |
| 13 heats, mould supply matched to count | infeasible | — | — | 0.812 | Mould supply n/16 sets/h (changes with the count) Infeasible: No plan near the usual start hours satisfies the shift, mould, buffer and contract-demand limits |
| Opening mould stock 1 | optimal | ₹1,119 | 596.7 | 0.750 |  |
| Opening mould stock 2 | optimal | ₹1,119 | 596.7 | 0.750 |  |
| Opening mould stock 3 | optimal | ₹1,119 | 596.7 | 0.750 |  |
| Opening mould stock 4 | optimal | ₹1,088 | 580.0 | 0.750 |  |
| Proposed TN bands (peak 06-08, 17-24; not ordered) | optimal | ₹1,257 | 670.3 | 0.750 | Scenario: proposed, not ordered (The Hindu, 28 Nov 2026) |

Custom solves on this server (session-scoped): 10 heats → optimal, ₹3,513/day; Mould supply matched to the heat count: 10 sets over 16 h = 0.625 sets/h. 13 heats → infeasible: 13 heats x 75 min = 975 min of furnace time exceeds the 960-minute shift on 1 supply.

### ToD bridge: daily saving × production days to the annual ToD measure

| Item | ₹/yr | Basis |
| --- | --- | --- |
| Scheduler default next day x 300 production days | ₹3,26,250 | Rs 1,087.50/day on the after-practice static base-load forecast |
| Representative-day loads and PF at the ToD step | ₹0 | Same MILP on the practices in force at the scheduling step (SEC, base load, PF held fixed) |
| Furnace priced in 15-minute blocks (energy-preserving averaging) | ₹0 | Slot profile averaged into DISCOM blocks; band edges on whole hours, so energy by band is unchanged |
| Cooling window moves with the plan (interaction) | ₹35,775 | Cooling runs first heat to power-off + after-run under each plan |
| Other loads | ₹0 | Fixed loads do not depend on the plan |
| Demand and PF charges | ₹0 | MD below the 90% floor in both plans; PF rule unchanged |
| **Total = annual ToD measure** | **₹3,62,025** | reconciles: True; 5,400 kWh/yr of cooling moves with the plan |

## 6. Annual model, capex and the savings ladder (modelled)

| Scenario | Bill saving / yr | Bill reduction | kWh saved | t CO₂ saved | Payback (all-in) |
| --- | --- | --- | --- | --- | --- |
| TNERC HT Tariff I (T.O. 7 of 2026), if every fix is kept up | ₹33.71 lakh | 6.1% | 386,958 | 261 | 11.6 months |
| Legacy Round-1 reproduction (illustrative tariff) | ₹83.10 lakh | 15.4% | 539,238 | 388 | 3.9 months |
| Proposed TN peak bands (06-08, 17-24; night 00-05), not ordered: scenario only | ₹34.69 lakh | 6.3% | 385,758 | 260 | 11.3 months |

Proposed bands: ToD measure ₹4.16 lakh/yr; Proposed, not ordered (The Hindu, 28 Nov 2026). The live preset is unchanged.

TN measures (sequential attribution):

| Measure | kWh / yr | ₹ / yr | Physical basis |
| --- | --- | --- | --- |
| Switch off idle loads after shift | 127,286 | ₹9.55 lakh | Stops the compressor idling at 25.1 kW overnight and on 65 idle days and cuts off-shift lighting from 12 to 5 kW. |
| Compressed-air leak index + repair | 60,952 | ₹5.14 lakh | Repairing the leaks an inspection finds cuts leakage from an assumed 30% to 10% of compressor load (17.1 to 4.4 kW over 16 h x 300 production days); the alert only asks for the inspection and saves nothing itself. |
| Cooling-pump interlock + VFD | 135,000 | ₹10.47 lakh | Replaces continuous 24 h cooling at 30 kW with a 24 kW VFD running from first heat to 2 h after power-off on production days only. |
| Furnace holding-time & lid alerts | 58,320 | ₹4.92 lakh | gross shorter-hold scenario with no extra empty wait (no extra standby or lining loss): 7.96 fewer hold min/heat x 100 kW (13.27 kWh/heat) plus closed-lid turnaround loss (3.00 kWh/heat), x 3,600 heats/yr (GPG 50 and Otto Junker; no melt-phase lid saving claimed). The slot shape keeps total heat energy but approximates the ToD price. |
| ToD-aware heat scheduling | 5,400 | ₹3.62 lakh | Moves heats out of peak tariff hours (+25%, 06-10 and 18-22) under mould, buffer and demand limits using the live MILP scheduler, including the cooling window that shifts with the plan. |
| Power-factor (APFC) tuning | 0 | ₹0.00 lakh | Raises PF from 0.950 to 0.985, which saves Rs 0 on the kWh bill while PF stays at or above 0.90 (still lowers kVA and losses). |

**Largest annual measure:** Cooling-pump interlock and VFD (₹10.47 lakh/yr, 31.1% of total bill saving).

**Derived furnace physics breakdown** (UK Good Practice Guide 50 (ETSU, revised Feb 2000) Fig. 11, Table 4 & p. 9; Otto Junker 15 t holding losses scaled by surface area.):

| Component | Per heat | Per t liquid | Per year (3,600 heats) |
| --- | --- | --- | --- |
| Avoided holding (7.96 min × 100 kW) | 13.27 kWh | 8.85 kWh/t | 47,778 kWh |
| Closed-lid turnaround (5.4 → 3.4 kWh/t) | 3.00 kWh | 2.00 kWh/t | 10,800 kWh |
| **Total furnace reduction** | **16.27 kWh** | **10.85 kWh/t** | **58,578 kWh** |

Gross shorter-hold scenario assuming removed hold time becomes no extra empty wait (no extra standby or lining loss). Avoided holding uses capped-lognormal mean hold minutes x mean hold kW (in-heat sampling dips reduce twin holding by ~0.2 kWh/heat). Melt-phase lid_open_penalty (2-4%) is held unchanged: scrap charging requires opening the lid. In the annual pricing profile the slot shape keeps total heat energy but approximates the ToD price.

Cooling after-run sensitivity (an OEM input; the after-run wraps past midnight):

| After-run | Cooling measure ₹/yr | ToD measure ₹/yr | Total ₹/yr |
| --- | --- | --- | --- |
| 2 h | ₹10.47 lakh | ₹3.62 lakh | ₹33.71 lakh |
| 4 h | ₹9.45 lakh | ₹3.62 lakh | ₹32.68 lakh |
| 5 h | ₹8.94 lakh | ₹3.62 lakh | ₹32.17 lakh |
| 6 h | ₹8.42 lakh | ₹3.62 lakh | ₹31.66 lakh |

**Capex** (Schneider Electric India price list w.e.f. 15 Jan 2026 (MRP; invoice = MRP - discount + GST); Schneider lines at MRP, every other line a planning assumption, no quote):

| Group | Line | Qty | Unit MRP | Amount | Label |
| --- | --- | --- | --- | --- | --- |
| Starter kit | EasyLogic PM2230 power and energy meter (METSEPM2230D) | 1 | ₹40,550 | ₹40,550 | Schneider MRP |
| Starter kit | PowerTag Rope 2000 A (A9MEM1593) | 1 | ₹71,558 | ₹71,558 | Schneider MRP |
| Starter kit | Panel Server PAS600 (PAS600) | 1 | ₹47,982 | ₹47,982 | Schneider MRP |
| **Starter kit** | MRP total / installed planning figure |  | ₹1,60,090 | **₹3,00,000** (range ₹2,66,290–₹3,72,490) | planning assumption, no quote |
| Full kit | EasyLogic PM2230 power and energy meter (METSEPM2230D) | 1 | ₹40,550 | ₹40,550 | Schneider MRP |
| Full kit | PowerTag Rope 2000 A (A9MEM1593) | 1 | ₹71,558 | ₹71,558 | Schneider MRP |
| Full kit | PowerTag Rope 600 A (A9MEM1591) | 1 | ₹63,853 | ₹63,853 | Schneider MRP |
| Full kit | PowerTag F160 (A9MEM1580) | 6 | ₹32,616 | ₹1,95,696 | Schneider MRP |
| Full kit | Panel Server PAS600 (PAS600) | 3 | ₹47,982 | ₹1,43,946 | Schneider MRP |
| **Full kit** | MRP total / installed planning figure |  | ₹5,15,603 | **₹7,00,000** (range ₹6,21,803–₹7,87,003) | planning assumption, no quote |
| Savings bundle | Cooling-pump VFDs + furnace interlock |  |  | ₹3,00,000 | planning assumption, no quote |
| Savings bundle | Compressed-air leak survey + repair |  |  | ₹1,50,000 | planning assumption, no quote |
| Savings bundle | Compressor auto-stop / sequencing |  |  | ₹1,00,000 | planning assumption, no quote |
| Savings bundle | Furnace lid repair + pour-ready signal |  |  | ₹2,00,000 | planning assumption, no quote |
| Savings bundle | Lighting timers |  |  | ₹50,000 | planning assumption, no quote |
| Compliance (not credited to TN savings) | Detuned APFC panel |  |  | ₹6,00,000 | planning assumption, no quote; PF and harmonics compliance; Rs 0 TN saving while PF >= 0.90 |
| Compliance (not credited to TN savings) | Active harmonic filter |  |  | ₹11,00,000 | planning assumption, no quote; Conditional on measured THD at commissioning |

| Capex basis | ₹ | Payback (TN annual model) |
| --- | --- | --- |
| All-in: Full kit + savings bundle + compliance | ₹32,00,000 | 11.6 months |
| Full kit + savings bundle | ₹15,00,000 | 5.5 months |
| All-in, conservative scenario | ₹32,00,000 | 15.0 months |
| Zero plan principal (kit + savings bundle) | ₹15,00,000 | — |

**Annual payback scenarios** (Gross shorter-hold scenario with no extra empty wait (no extra standby or lining loss), derived from twin + GPG 50 / Otto Junker physics (614.3 to 603.5 kWh/t liquid): 7.96 avoided hold min/heat x 100 kW (47,778 kWh/yr) plus closed-lid turnaround (10,800 kWh/yr); no melt-phase lid saving claimed. The slot shape keeps total heat energy but approximates the ToD price. Excludes Rs 25,000 Energy X-Ray audit, maintenance, finance cost and tax.)

| Scenario | Gross ₹/yr | Net after SaaS ₹/yr | All-in (₹32 lakh) | Kit + bundle (₹15 lakh) |
| --- | --- | --- | --- | --- |
| Full adoption (100% of modelled gross saving) | ₹33.71 lakh | ₹32.99 lakh | 11.6 months | 5.5 months |
| Half realisation (50% of modelled gross saving) | ₹16.86 lakh | ₹16.14 lakh | 23.8 months | 11.2 months |
| Without furnace holding and lid-turnaround saving (614.3 kWh/t unchanged) | ₹28.79 lakh | ₹28.07 lakh | 13.7 months | 6.4 months |

The savings ladder (each rung answers a different question; they are not added):

| Rung | ₹ / yr | Low | High | Basis |
| --- | --- | --- | --- | --- |
| Legacy Round-1 reproduction (illustrative kVAh tariff) | ₹83.10 lakh | ₹62.95 lakh | — | Legacy Round-1 annual model, kept for reproducibility: kVAh billing, solar 09-17 x0.90, peak 18-22 x1.20, Rs 600/kVA on recorded MD, 0.72 t/MWh. Low = conservative scenario. |
| Middle estimate (Monte Carlo P50, range P10-P90) | ₹29.81 lakh | ₹27.78 lakh | ₹31.73 lakh | 5,000 of 5,000 assumed draws on the TN annual model; P50 shown with P10 and P90. Low end 1.15 is a policy scenario (the Nov 2022 15% peak rate applied to LT-IIIB, not HT); the HT peak surcharge in force is 25%. |
| If every fix is kept up | ₹33.71 lakh | ₹26.25 lakh | — | Same annual model on TNERC HT Tariff I (T.O. 7 of 2026): kWh billing, peaks 06-10 and 18-22 x1.25, night x0.95, demand on max(MD, 1,710 kVA). Low = conservative scenario. |
| Estimated on twin, annualised (calendar-weighted) | ₹31.82 lakh | ₹17.56 lakh | — | Whole-facility regression on 16 usable twin reporting days: Rs 144,361 over 16 usable reporting days. Counts 12 of 25 production days and 4 of 4 idle days (25.0% idle vs 13.8% in the reporting period). On production days alone: 5.9%. Calendar-weighted: 300 production + 65 idle days/yr (17.8% idle, plant calendar mix). Low = excluded days earn nothing (16-day sum treated as a month). Energy only (ToD and PF bill effects excluded). No rupee band: the 90% band is on kWh only. |

Monte Carlo: 5,000 of 5,000 assumed draws; P10 / P50 / P90 ₹27.78 lakh / ₹29.81 lakh / ₹31.73 lakh; all-in payback P50 13.2 months; P(payback < 12 months) 1.8%. Independent triangular draws over the stated input ranges on the annual model; percentiles describe those assumptions, not a confidence interval. PF tuning, scheduling and switch-off/interlock are treated as adopted in every draw. Heat plans are solved on bucketed inputs (SEC 5 kWh/t, peak multiplier 0.05) and priced at each draw's exact values; payback is all-in (kit + savings bundle + compliance). Low end 1.15 is a policy scenario (the Nov 2022 15% peak rate applied to LT-IIIB, not HT); the HT peak surcharge in force is 25%.

Scale-up: 1,000 similar hypothetical adopters: about 151 GWh, 102 kt CO2 and Rs 132 crore a year (conservative: 1,000 similar hypothetical adopters: about 116 GWh, 78 kt CO2 and Rs 103 crore a year). Per site about 151 MWh/yr; 10 sites about 1.5 GWh/yr. 1,000 similar hypothetical adopters: an average 2 GWh/yr cluster foundry each (assumption) x the model's % kWh and % bill saving; CO2 at 0.675 t/MWh; bill value at the model's average Rs 10.81/kWh. A fleet scenario with full adoption and no selection loss, not a market estimate; it depends on load factor, contract and mix.

## 7. Pro and Zero on the twin run-rate (modelled)

Owner pays Rs 32.0 L for meters, repairs and compliance equipment together (Rs 15.0 L for the Full kit + savings bundle only) and Rs 6,000/month SaaS; saving = twin run-rate. Financier funds the Full kit + savings bundle (Rs 15.0 L) and receives 30% of the estimated saving for 36 months; compliance items stay with the owner. Zero invoices its share of the estimated saving on usable days only: days excluded by the meter or heat-data checks are not invoiced.

| Plan / case | Saving ₹/month | Payback or recovery | 36-month result |
| --- | --- | --- | --- |
| Pro, 30-day equivalent | ₹2,70,676 | 12.1 months all-in; 5.7 months kit + bundle | net after all-in capex ₹63.28 lakh |
| Pro, conservative (excluded days earn nothing) | ₹1,44,361 | 23.1 months all-in; 10.8 months kit + bundle | net after all-in capex ₹17.81 lakh |
| Zero, 30-day equivalent | ₹2,70,676 | financier recovers ₹15.0 lakh in 18.5 months | invoice ₹81,203/month; financier net ₹14.23 lakh; plant keeps ₹68.21 lakh |
| Zero, conservative | ₹1,44,361 | 34.6 months | financier net ₹0.59 lakh |
| Zero lender downside, 20% shortfall | ₹2,70,676 | 23.1 months | surplus ₹8.39 lakh; break-even shortfall 49% |
| Zero lender downside, conservative + 20% shortfall | ₹1,44,361 | 43.3 months | surplus ₹-2.53 lakh |

Twin energy savings only; excludes finance cost, service fees beyond the SaaS, and bill-only measures (ToD, PF), which need agreed bill-based terms. All non-Schneider capex is a planning assumption, no quote. Zero funds the Full kit + savings bundle only. Undiscounted receipts before cost of funds, service, defaults and tax; all non-Schneider capex is a planning assumption, no quote.

## 8. Owner options, not in the headline (modelled)

**Contract-demand right-sizing** ((billable before - max(MD, 90% x new CD)) x Rs/kVA/month x 12 on monthly MDs (para 3.1.1.7). Owner option, not added to the headline; check the TN Supply Code procedure and the 'levy for exceeding contracted demand' before filing.)

| Candidate CD | Complete months (2026-08, 2026-09, 2026-10) | Levy risk | Including the current month | Levy risk |
| --- | --- | --- | --- | --- |
| 1,850 kVA | ₹3.19 lakh/yr | no | ₹2.39 lakh/yr | no |
| 1,800 kVA | ₹4.52 lakh/yr | no | ₹3.39 lakh/yr | yes |
| 1,750 kVA | ₹5.24 lakh/yr | no | ₹3.93 lakh/yr | yes |

Monthly MD: 2026-08 1,669.0 kVA, 2026-09 1,655.2 kVA, 2026-10 1,590.4 kVA, 2026-11 1,826.6 kVA (to date). 2026-11 to date (incomplete) includes a 1,826.6 kVA block at 2026-11-28 06:30 (the twin's scripted demand spike). With it, any CD below that MD carries a levy risk for exceeding contracted demand; the screen uses the complete months.

**Green tariff** (TNERC T.O. 7 of 2026, para 3.1.1.12 (certificate at 110% of the category tariff)): ₹0.75/kWh extra, ₹1,111 per t CO₂, ₹35.4 lakh/yr on 4,721,433 kWh. Market-based Scope 2 only; not CBAM embedded emissions for iron and steel.

## 9. Renewables screening (modelled)

| Open access (solar, 09–17) | No rooftop | After 350 kWp rooftop |
| --- | --- | --- |
| Covered kWh/yr (residual load in the supply hours) | 2,648,870 | 2,277,206 |
| Avoided grid rate (load-weighted) | ₹7.714 | ₹7.713 |
| Break-even generator tariff, before losses | ₹4.68 | ₹4.68 |
| Same, if the additional surcharge applies | ₹4.05 | ₹4.05 |
| CO₂ t/yr if green attributes are retired / not retired | 1,788 / 0 | 1,537 / 0 |

Charges: wheeling ₹1.04, cross-subsidy surcharge ₹1.99, additional surcharge ₹0.63 per kWh. A generator tariff below Rs 4.68/kWh (Rs 4.05 if the additional surcharge applies) beats the avoided grid energy rate, before transmission losses and banking. Group captive usually avoids the CSS in TN (confirm). OA dispatched against the residual load after 350 kWp rooftop self-use (371,664 kWh/yr in the supply window); the contracted OA capacity is assumed to meet that residual. Full green supply of the whole load is a separate hypothetical, not a dispatched case.

Rooftop notes: No network charge on self-consumed rooftop solar (Madras HC struck it down, Mar 2025; confirm appeal status).

## 10. Carbon worksheets (simulated)

Canonical period: Last 30 full days: 29 Oct 2026 00:00 to 28 Nov 2026 00:00 IST (end exclusive); data revision `r502ded340c05e57`. The Carbon page, its PDF and the share link use the same period and revision (PDF link: `/api/carbon/passport.pdf?period=last_30d&product=sg_fitting&at=2026-11-28T20%3A05%3A00%2B05%3A30&data_revision=r502ded340c05e57`).

| Product | CN | Heats | Good t | kWh / t good | CBAM embedded | Other upstream | Electricity | Total | Passport id |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19 10 | 7307 19 10 | 108 | 101.9 | 1,429 | 1.017 | 0.190 | 0.965 | 2.172 | `4a2516eba7ad` |
| Grey-iron pipe fitting, CN 7307 11 90 | 7307 11 90 | 185 | 174.4 | 1,384 | 0.335 | 0.127 | 0.934 | 1.396 | `876887be75a5` |

| Product | Charge mix (assumption) | Pig-iron lever | EU default (CN) | With 2026 mark-up | Default / worksheet |
| --- | --- | --- | --- | --- | --- |
| SG500-7 | steel scrap 40%, foundry returns 32%, pig iron 25%, ferroalloys 3% | +10 pp pig iron adds 0.40 t CO2 per t good | 3.859 | 4.245 | 3.8× |
| FG260 | steel scrap 55%, foundry returns 35%, pig iron 8%, ferroalloys 2% | +10 pp pig iron adds 0.40 t CO2 per t good | 3.859 | 4.245 | 11.5× |

Default reference: EU CBAM default value for India, European Commission default-values file v2 (per Implementing Regulation (EU) 2026/1740 correcting 2025/2621; informational copy), before the yearly mark-up (EU, country of origin India). Mark-up on default values: 10% in 2026, 20% in 2027, 30% from 2028. 2026 obligation is embedded emissions minus a free-allocation adjustment of 97.5% of the EU benchmark. Importer threshold 50 t/yr; certificate sales from 2027-02-01; first declaration by 2027-09-30. Actual values need verification; this worksheet is not one.

Direct-emission inventory (SG worksheet): LPG ladle preheat: included (0.15 t CO2 per production day (configured assumption)); Induction melting: included (Electric: no on-site combustion; electricity is reported as indirect); Carbon additions to the charge (recarburiser): not included (Not modelled; add from the charge sheet if carbon additions are logged); Diesel generator / forklifts / other fuels: not included (Not metered; assumed none here; confirm with fuel purchase records).

Unallocated auxiliary energy: 0 kWh; unmatched furnace energy 12,803 kWh (95.2% matched). Grid factor: CEA CO2 Baseline Database v22.0, Table S (FY2025-26 weighted average 0.675 t CO2/MWh). Baseline-phase comparison: SG500-7 2.244, FG260 1.472 t CO₂/t good. This is a worksheet, not a CBAM declaration: actual values need determination and verification under the CBAM rules.

## 11. Tariff and the November bill (assumption, simulated)

**TNERC HT Tariff I (T.O. 7 of 2026)** (In force: T.O. 7 of 2026): kWh at ₹7.50; demand ₹608/kVA-month on max(15-minute MD, 90% of 1,900 kVA = 1,710 kVA). ToD: 00–05 ×0.95, 05–06 ×1.00, 06–10 ×1.25, 10–18 ×1.00, 18–22 ×1.25, 22–24 ×0.95. PF: Whole deficit below 0.90 charged at its band's rate: PF from 0.85 1.0% per 0.01; PF from 0.75 1.5% per 0.01; lower PF 2.0% per 0.01. Applied to the energy (consumption) charge; confirm on the plant bill.

Source: TNERC Suo-motu T.O. No. 7 of 2026 (07 Dec 2026, effective 01 Jul 2026), TNPDCL copy https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf (same rates as T.O. 6 of 2025, https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf). HT Tariff I (para 3.1.2): energy 750 paise/kWh (Rs 7.50/kWh), demand Rs 608/kVA/month. Billable demand = max(recorded kVA, 90% of contracted demand) (para 3.1.1.7); 15-minute MD integration (para 3.1.1.8); peak +25% on energy charges 06-10 and 18-22 (para 3.1.1.9); night -5% 22-05 (para 3.1.1.10); low-PF compensation below 0.90 in three tiers (para 3.1.1.6); electricity tax levied in addition (para 3.1.1.13, was 3.1.1.14; not modelled).. FY2026-27: T.O. No. 7 of 2026 (07 Dec 2026, effective 01 Jul 2026) retains Rs 7.50/kWh, Rs 608/kVA-month, the 06-10/18-22 peak and 22-05 night bands, and the 90% billable-demand floor (following GoTN's no-increase announcement, The Hindu, 25 Jun 2026): confirm the billed rate on the plant's own bill. PF compensation (para 3.1.1.6): 0.85 <= PF < 0.90 -> 1% of consumption charges per 0.01 below 0.90; 0.75 <= PF < 0.85 -> 1.5% per 0.01 from 0.90; PF < 0.75 -> 2% per 0.01 from 0.90 (PF 0.80 -> 15%). No PF incentive is modelled. Electricity tax is excluded.

November to the clock, from the bot's bill reply (same API data): *Bill so far · Nov 2026* (28 days); Energy: 3,69,911 kWh · ₹30,84,829; Peak kWh (+25%): 1,65,979; Night kWh (-5%): 1,904; Max demand: 1,827 kVA · billed on 1,827 kVA (floor 1,710 kVA); Demand charge: ₹11,10,597; PF: 0.979 · PF penalty: ₹0; *Total: ₹41,95,426*; Electricity tax: not included; Tariff: TNERC HT Tariff I (T.O. 7 of 2026); Demo · simulated data

One PF assumption for kW ↔ kVA: Contract demand 1,900 kVA x assumed PF 0.985 (after-practice PF; the scheduler uses the same value).

## 12. Automated tests

| Suite | Passed | Total | Failed | Seconds |
| --- | --- | --- | --- | --- |
| engine | 294 | 294 | 0 | 98.4 |
| api | 1245 | 1245 | 0 | 290.1 |
| gateway | 22 | 22 | 0 | 25.8 |
| web | 127 | 127 | 0 | 2.4 |

A recorded internal run at 2026-12-23 05:24 UTC on Python 3.12.3, commit `5f69a02` with uncommitted changes (`python scripts/test_report.py`).

## 13. What this prototype does not prove

- **No Indian plant has run UrjaLens.** All foundry operating data comes from the digital twin of a simulated Coimbatore foundry.
- **Output and quality are assumed, not measured.** The twin draws its own job list; good tonnes use an assumed 65% casting yield. A pilot must log good tonnes, rejects and tap temperature.
- **The twin is less noisy than a real plant**, so its M&V band is optimistic (compare section 1).
- **Detective accuracy** is shown on injected events only; false alarms per clean shift are not yet scored.
- **Tariff:** the model uses TNERC HT Tariff I (T.O. 7 of 2026); the billed rate must still be confirmed on the plant's own bill. Electricity tax is not included.
- **Capex:** Schneider lines are MRP from the price list; every other line is a planning assumption with no quote.
- **Carbon precursors** come from an assumed charge mix; CN classification needs a customs broker.
- **WhatsApp copy** in Tamil, Hindi, Kannada and Telugu awaits native-speaker review (`docs/TRANSLATIONS.md`).
