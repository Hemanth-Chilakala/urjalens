# UrjaLens validation report

Generated from the running API (`scripts/validation_report.py`) on the demo clock **2026-11-28 20:04 IST**, dataset `twin-v1` (172,564 one-minute rows, 2026-08-01 to 2026-11-28). The digital twin is deterministic: rerunning on the same date gives the same numbers; on another date the 120-day window shifts and figures move slightly.

Every figure carries one of four provenance labels: **measured** (real meter data), **simulated** (digital twin), **modelled** (annual model, scheduler) and **assumption** (configuration). This report keeps them apart. **All foundry operating data is simulated**; the only measured data is the public Korean steel-plant dataset in section 1.

## Summary

| Claim | Evidence | Provenance | Result |
| --- | --- | --- | --- |
| The meter analytics work on real industrial data | UCI Steel Industry Energy Consumption (35,040 readings) | measured | PF 0.809; daily M&V fit CV(RMSE) 37.9%, which **fails** the prototype's 25% criterion (no production driver in the data) |
| Heats are found from the furnace power signature alone | 1,231 ground-truth heats in the twin | simulated | precision 99.4%, recall 99.8%, median heat-energy error 0.06% |
| The waste detectives find injected faults | 15 labelled events | simulated | 15 of 15 found (false alarms on clean days not yet scored) |
| Savings can be estimated with a production-adjusted baseline | 58 baseline days, 26 usable reporting days | simulated | 9.1% less electricity than the adjusted baseline, ±14% (90%, regression only); fit meets the prototype daily criteria |
| The heat scheduler is correct and its saving is fair | MILP vs Round-1 DP; feasible reference plan | modelled | MILP = DP on 2 cases; next production day saves ₹1,730/day vs a feasible tariff-blind reference |
| The annual case holds on the real state tariff | Annual model on TN HT-I A (FY2025-26) | modelled | ₹46.9 lakh/yr (8.3% of the bill), payback 6.9 months |
| Round-1 numbers are reproducible | Annual model on the Round-1 tariff | modelled | reproduced exactly: ₹83.1 lakh/yr (15.4%) |
| The carbon worksheet keeps the CBAM boundary | Ductile-iron fitting, last 30 days | simulated | CBAM embedded 0.405, electricity 0.966, total 1.498 t CO₂/t good |
| The code is tested | engine + API + bot suites | — | 1085/1085 passed (2026-11-28 14:34 UTC) |

## 1. Real meter data: UCI steel plant (measured)

DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 (`data/public/uci_steel_industry/`). It is not a foundry and has no production log, so it tests the meter analytics, not UrjaLens savings.

| Check | Result |
| --- | --- |
| Energy-weighted billing power factor | 0.809 |
| Share of energy in the TN peak bands (06–10, 18–22), applied as a counterfactual | 36.0% |
| Night idle base load (median) | 12.8 kW |
| Load factor | 17.4% |
| M&V regression features | weekday, Maximum_Load_minutes |
| R² / CV(RMSE) / NMBE | 0.574 / 37.9% / 0.0% |
| Prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE within ±10%) | **not met** |

**What the failed fit means.** With only weekday and load-type minutes, a daily model explains 57% of the variance. A CV(RMSE) of 37.9% is too high to estimate savings at this plant with these drivers. One plausible reason is the missing production driver. That is why UrjaLens asks for a ten-second heat log (heat number, grade, weight) over WhatsApp: tonnes tapped is the driver that makes a whole-facility baseline work in a foundry.

The 25% / ±10% daily limits are this project's acceptance criteria, interpolated between published hourly and monthly guidance; they are not a certification.

## 2. Heat detection against twin ground truth (simulated)

Heats are found from the furnace CT channel alone with a hysteresis state machine (off → melt → hold → off) and matched to the operator log by tap time.

| Metric | Value |
| --- | --- |
| Ground-truth heats / detected | 1,231 / 1,237 |
| Precision / recall / F1 | 99.4% / 99.8% / 0.996 |
| Median / p95 absolute heat-energy error | 0.06% / 0.33% |
| Median absolute start and hold-time error | 0 min / 0 min |

The 2 missed and 8 extra detections are boundary cases: two back-to-back heats with no full power-off between them read as one, or a long charging pause reads as two. A merged heat is flagged on the Heats page and left out of the specific-energy averages. This is a test on the twin, not on an unseen plant.

## 3. Waste detectives against injected events (simulated)

| Injected event | Events | Detected |
| --- | --- | --- |
| Compressor left on over a Sunday | 1 | 1 |
| Compressed-air leaks | 1 | 1 |
| Heats pushed into a peak band | 1 | 1 |
| Long furnace holding | 2 | 2 |
| APFC stage failure (low PF) | 4 | 4 |
| Compressor not isolated overnight | 3 | 3 |
| Unscheduled auxiliary load | 1 | 1 |
| Cooling interlock bypassed overnight | 1 | 1 |
| 15-min demand spike near contract demand | 1 | 1 |

Detection requires the expected detective, the right channel and overlapping time. Several event types have a single example, so this shows each rule fires; it does not estimate field accuracy. The false-alarm rate per clean shift is not yet scored. Findings are grouped by root cause so one physical problem is one action, and the open-opportunity total counts each cause once. A demand spike is shown as a *risk if repeated*, priced above the 90% billing floor, and is not added to the opportunity total.

## 4. Savings estimated on the twin (simulated)

Whole-facility daily regression in the style of IPMVP Option C. Baseline: the metering-only period. Reporting: 2026-10-30 to 2026-11-27, all measures in place, with realistic slippage (the compressor is left on about one night in ten, holding time still varies).

| Item | Value |
| --- | --- |
| Model | kWh/day = 1,645 + 537.2 × liquid_t + 6,225.0 × production_day |
| Baseline days n / effective n (lag-1 autocorrelation 0.03) | 58 / 54.4 |
| R² / CV(RMSE) / NMBE | 0.9946 / 2.9% / 0.0% |
| Prototype daily fit criteria | met |
| Usable reporting days | 26 |
| Estimated avoided electricity | 35,001 kWh, 9.1% of the adjusted baseline (30-day equivalent 40,386 kWh) |
| Regression uncertainty, 90% | ±4,809 kWh (±14%) |
| Estimated value of the avoided electricity | ₹2.9 lakh at each day's simulated TN energy rate |

**Data-quality gate.** A day is used only if at least 95% of its minutes have meter data, its detected heats explain at least 97% of furnace kWh and at least 90% of heats are logged. 7 days were excluded: 2026-09-05 (heat log covers 85% of heats); 2026-09-10 (detected heats explain 96.4% of furnace kWh (meter gap inside a heat)); 2026-10-08 (heat log covers 82% of heats); 2026-10-27 (heat log covers 85% of heats); 2026-11-03 (heat log covers 83% of heats); 2026-11-09 (heat log covers 83% of heats); 2026-11-26 (detected heats explain 96.7% of furnace kWh (meter gap inside a heat)).

**Uncertainty.** The band uses the ASHRAE Guideline 14 form with autocorrelation, ΔE/E = 1.26·t·CV·√[(n/n′)(1+2/n′)(1/m)]/F. It covers regression error only: meter error, non-routine changes and the twin's own simplifications are not in it.

**Why kWh per tonne in the model (537) is below the furnace's own ~615–650 kWh/t.** Part of each heat's energy is fixed per heat (ramp, holding, lid losses), and the number of heats moves almost in step with tonnes. With only 10–13 heats a day, that per-heat energy is absorbed by the production-day term; heats per day was rejected as a second driver because it is collinear with tonnes (variance inflation above 10) and flipped the tonne coefficient negative. The adjusted baseline is unaffected; the coefficient should not be read as furnace SEC.

**The twin is cleaner than a real plant.** A daily CV(RMSE) of a few per cent is far tighter than a real foundry would show; expect a wider band on site (compare section 1).

### Reconciliation with the annual model (TN tariff)

| Per 30 days | Annual model (base case) | Estimated on the twin |
| --- | --- | --- |
| Energy saved | 43,437 kWh | 40,386 kWh (93%) |
| Value of energy measures | ₹3.4 lakh | ₹3.3 lakh |
| ToD-aware heat scheduling | ₹0.5 lakh | Not a kWh saving. Checked from the bill ToD split: peak-band share of kWh, before vs after (peak energy share tile). |
| Power-factor (APFC) tuning | ₹0.0 lakh | Not a kWh saving. Checked from the monthly bill: average PF against the tariff's 0.90 penalty threshold. |

The annual model is the TN-tariff scenario at full, sustained adoption. The twin's reporting period keeps realistic slippage (the compressor is left on about one night in ten, holding time still varies), so the whole-facility estimate is below the model. ToD shifting and PF correction change the bill rather than the kWh, so they are checked from the tariff bands and the bill, not by this regression. Scheduling also changes the cooling run window: in Round 1 the ToD measure carried 21,600 kWh/yr of cooling energy; on the TN plan it carries 7,200 kWh/yr. That interaction is counted under scheduling, not cooling.

## 5. Heat scheduler (modelled)

A mixed-integer programme (scipy / HiGHS) on 10-minute slots with mould-readiness, floor-buffer, power-supply and per-slot contract-demand constraints. Each heat uses the twin's furnace physics: a 70-minute cycle including the tap (p75 of simulated heats) with per-slot power 1,160, 1,160, 1,160, 1,160, 725, 170, 0 kW (922.5 kWh per heat).

**The saving is measured against a fair reference.** The reference is the tariff-blind feasible plan nearest the usual start hours, under the same constraints. The plant's usual start hours on their own are not a valid plan with a real heat cycle: Heat at 21:00 does not finish inside the shift; 9 heats start before the furnace is free (cycle 70 min), first at 08:00; Floor buffer exceeded at 07:20–08:00, 08:40–09:00, 15:20–16:00 (up to 5.75 sets vs 5).

| Next production day | Value |
| --- | --- |
| Day | Mon 30 Nov (rolled from 2026-11-29, a non-production day) |
| Heats | 12 |
| Reference plan | feasible |
| Solver status / time | optimal / 130 ms |
| Peak-band starts moved | 1 |
| Energy-cost saving vs the reference | ₹1,730/day (₹5.2 lakh/yr) |

Under the TN tariff both peaks (06–10, 18–22) fall inside the 06:00–22:00 two-shift day, and 12 heats of 70 minutes need most of it, so some heats must melt in a peak band. Scheduling is therefore worth far less here than in Round 1 (one evening peak, 60-minute heats). The MILP's optimum equals the Round-1 hourly dynamic programme on the cross-check cases.

## 6. Annual model and the savings ladder (modelled)

| Scenario | Bill saving / yr | Bill reduction | kWh saved | t CO₂ saved | Payback (all capex) |
| --- | --- | --- | --- | --- | --- |
| TN HT-I A tariff (primary) | ₹46.9 lakh | 8.3% | 521,238 | 352 | 6.9 months |
| Round-1 illustrative tariff (legacy) | ₹83.1 lakh | 15.4% | 539,238 | 388 | 3.9 months |

TN measures (sequential attribution, each credited only with its incremental saving):

| Measure | kWh / yr | ₹ / yr |
| --- | --- | --- |
| Switch off idle loads after shift | 127,286 | ₹9.6 lakh |
| Compressed-air leak index + repair | 60,952 | ₹5.1 lakh |
| Cooling-pump interlock + VFD | 136,800 | ₹10.6 lakh |
| Furnace holding-time & lid alerts | 189,000 | ₹15.9 lakh |
| ToD-aware heat scheduling | 7,200 | ₹5.7 lakh |
| Power-factor (APFC) tuning | 0 | ₹0.0 lakh |

Power-factor tuning is worth ₹0 on a TN HT bill while PF stays at or above the penalty threshold, and demand reductions below the 1,710 kVA billing floor save nothing. The Round-1 figures used an illustrative kVAh tariff with a single evening peak and are kept only for reproducibility.

Each rung of the savings ladder answers a different question; they are not added together:

| Rung | ₹ / yr | Basis |
| --- | --- | --- |
| Round-1 modelled (illustrative kVAh tariff) | ₹83.1 lakh (conservative case ₹62.9 lakh) | Round-1 annual model: kVAh billing, solar 09-17 x0.90, peak 18-22 x1.20, Rs 600/kVA on recorded MD, 0.72 t/MWh. Low = conservative scenario. |
| TN HT tariff, modelled | ₹46.9 lakh (conservative case ₹33.0 lakh) | Same annual model on TN HT-I A (FY2025-26): kWh billing, peaks 06-10 and 18-22 x1.25, night x0.95, demand on max(MD, 1,710 kVA). Low = conservative scenario. |
| Monte Carlo P10-P90 (TN) | ₹40.5 lakh (₹36.6 lakh–₹44.4 lakh) | 5,000 of 5,000 assumed draws on the TN annual model; P50 shown with P10 and P90. |
| Estimated on twin, annualised | ₹35.2 lakh (₹30.4 lakh–₹40.0 lakh) | Whole-facility regression on 26 complete twin reporting days, x 365/30; energy only (ToD and PF bill effects excluded); band = regression uncertainty at 90%. |

Monte Carlo: 5,000 of 5,000 assumed draws. Independent triangular draws over the stated input ranges on the annual model; percentiles describe those assumptions, not a confidence interval. PF tuning, scheduling and switch-off/interlock are treated as adopted in every draw. Its P50 sits below the base case because the draws assume only partly sustained operating gains (mode 90%, range 60–100%).

Scale-up: 1,000 plants x an average 2 GWh/yr cluster foundry (Round-1 method, assumption) x the model's % kWh and % bill saving; CO2 at 0.675 t/MWh; bill value at the model's average Rs 10.73/kWh. Result: 197 GWh, 132,739 t CO₂ and ₹177 crore a year.

## 7. Carbon worksheet (simulated)

| Product | CN | CBAM embedded (direct + pig-iron precursor) | Other upstream (FeSi/FeSiMg, not CBAM) | Electricity (indirect) | Total | kWh / t good |
| --- | --- | --- | --- | --- | --- | --- |
| Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19 | 7307 19 | 0.405 | 0.127 | 0.966 | 1.498 | 1,430 |
| Grey-iron pipe fitting, CN 7307 11 | 7307 11 | 0.405 | 0.127 | 0.935 | 1.467 | 1,385 |

t CO₂ per t good casting, last 30 days. Grid factor: CEA CO2 Baseline Database v22.0, FY2025-26 (verify). For iron and steel goods CBAM counts direct and relevant precursor emissions; electricity is reported separately for the buyer's Scope 3. The precursor share comes from an assumed charge mix, so the CBAM-relevant figure is not yet measured: logging the charge make-up per heat is a pilot item. The CN heading check is illustrative and is not a customs classification. This is a worksheet, not a CBAM declaration: actual embedded values need determination and verification under the CBAM rules.

## 8. Tariff used

**TN HT-I A (FY2025-26)**: billed in kWh at ₹7.50; demand ₹608/kVA-month on the higher of the 15-minute MD and 90% of sanctioned demand (1,710 kVA); PF penalty only below 0.9. ToD bands: 00–05 ×0.95, 05–06 ×1.00, 06–10 ×1.25, 10–18 ×1.00, 18–22 ×1.25, 22–24 ×0.95.

Source: TNERC tariff order effective 1 Jul 2025, HT-I A industrial: Rs 7.50/kWh, Rs 608/kVA/month on max(recorded MD, 90% of sanctioned demand); no 2026 revision announced (The Hindu, 25 Jun 2026). ToD bands 06-10 and 18-22 x1.25, 22-05 x0.95: confirm against the current TNERC order. PF penalty below 0.90 at 1% of the energy charge per 0.01 is an assumption; no PF incentive. Confirm every element against the current TNERC tariff order and the plant's own bill before quoting rupees.

## 9. Automated tests

| Suite | Passed | Total | Seconds |
| --- | --- | --- | --- |
| engine | 185 | 185 | 28.9 |
| api | 900 | 900 | 46.9 |

Run at 2026-11-28 14:34 UTC on Python 3.12.3 (`python scripts/test_report.py`).

## 10. What this prototype does not prove

- **No Indian plant has run UrjaLens.** All foundry operating data comes from the digital twin. The DISCOM HT load-survey importer (`realdata.py`) is ready for a first pilot replay.
- **Output and quality are assumed, not measured.** The twin keeps heats, tonnes and a fixed 65% casting yield the same before and after; a pilot must log good tonnes and rejects.
- **The twin is less noisy than a real plant**, so its M&V uncertainty is optimistic (section 4).
- **Detective accuracy** is shown on injected events only; false alarms per shift on clean days are not yet scored.
- **Tariff and grid factor:** the TN HT details and the CEA v22 factor must be confirmed against the current TNERC order and the CEA publication.
- **Carbon precursors** come from an assumed charge mix; the CN heading check is not a customs classification.
- **Green open access** charges other than the published additional surcharge are placeholders that need a supplier quote.
- **WhatsApp copy** in Tamil, Hindi, Kannada and Telugu is machine-drafted and awaits native-speaker review (`docs/TRANSLATIONS.md`). Business-initiated messages need Meta-approved templates (`docs/WHATSAPP_TEMPLATES.md`); they are drafted, not registered.
