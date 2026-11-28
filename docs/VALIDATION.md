# UrjaLens validation report

Generated from the running API (`scripts/validation_report.py`) on the demo clock **2026-11-28 17:40 IST**, dataset `twin-v1` (172,420 one-minute rows, 2026-08-01 to 2026-11-28). The digital twin is deterministic, so rerunning the script on the same date gives the same numbers; on another date the 120-day window shifts and figures move slightly.

Every figure carries one of four provenance labels: **measured** (real meter data), **simulated** (digital twin), **modelled** (annual model) and **assumption** (configuration). This report keeps them apart.

## Summary

| Claim | Evidence | Provenance | Result |
| --- | --- | --- | --- |
| The analytics work on real industrial meter data | UCI Steel Industry Energy Consumption (35,040 readings) | measured | PF 0.809, peak share 18.0%, M&V fit CV(RMSE) 37.9% (**fails** ASHRAE ≤25%) |
| Heats are detected from the furnace power signature alone | 1,231 ground-truth heats in the twin | simulated | precision 99.4%, recall 99.8%, median kWh error 0.06% |
| Waste detectives find the injected faults | 15 labelled events | simulated | 15 of 15 detected |
| Savings are verified to IPMVP Option C / ASHRAE G14 | 60 baseline days, 29 reporting days | simulated | 8.5% avoided, ±14% at 90% confidence |
| The MILP scheduler is correct | MILP vs Round-1 dynamic programme | modelled | identical cost, solve 15 ms |
| Round-1 numbers are reproducible | annual model port | modelled | reproduced exactly: ₹83.1 lakh/yr, 15.4% |
| The code is tested | engine + API + bot suites | — | 796/796 passed (2026-11-28 12:10 UTC) |

## 1. Real meter data: UCI steel plant (measured)

DAEWOO Steel, Gwangyang, Korea, 2018: 35,040 fifteen-minute readings of kWh, lagging/leading kvarh and load type, CC BY 4.0 (`data/public/uci_steel_industry/`). It is not a foundry and has no production log, so it tests the meter analytics, not our savings.

| Check | Result |
| --- | --- |
| Energy-weighted billing power factor | 0.809 |
| Share of energy in the 18–22 h evening peak (Indian ToD bands applied) | 18.0% |
| Night idle base load | 12.8 kW |
| Load factor | 17.4% |
| M&V regression features | weekday, Maximum_Load_minutes |
| R² / CV(RMSE) / NMBE | 0.574 / 37.9% / 0.0% |
| ASHRAE Guideline 14 daily limits (CV ≤25%, NMBE ±10%) | **not met** |

**What the failed fit means.** With only weekday and load-type minutes, a daily model explains 57% of the variance; CV(RMSE) of 37.9% is outside the ASHRAE limit, so whole-facility savings at this plant could not be verified with these drivers. A production driver is missing. That is why UrjaLens collects a ten-second heat log (heat number, grade, tonnes) over WhatsApp: tonnes tapped is the driver that makes Option C work in a foundry.

## 2. Heat detection against twin ground truth (simulated)

Heats are found from the furnace CT channel alone with a hysteresis state machine (off → melt → hold → off) and matched to the operator log by tap time.

| Metric | Value |
| --- | --- |
| Ground-truth heats / detected | 1,231 / 1,235 |
| Precision / recall / F1 | 99.4% / 99.8% / 0.996 |
| Median / p95 absolute heat-energy error | 0.06% / 0.34% |
| Median absolute start and hold-time error | 0 min / 0 min |

The 3 missed and 7 extra detections are boundary cases: two back-to-back heats with no full power-off between them read as one, or a long charging pause reads as two. A merged heat is flagged on the Heats page ("Check: possible merged heats", energy above 1.6× the grade benchmark) and left out of the SEC averages.

## 3. Waste detectives against injected events (simulated)

| Injected event | Events | Detected |
| --- | --- | --- |
| Compressor left on over a Sunday | 1 | 1 |
| Compressed-air leaks | 1 | 1 |
| Heats pushed into the evening peak | 1 | 1 |
| Long furnace holding | 2 | 2 |
| APFC stage failure (low PF) | 4 | 4 |
| Compressor not isolated overnight | 3 | 3 |
| Unscheduled auxiliary load | 1 | 1 |
| Cooling interlock bypassed overnight | 1 | 1 |
| 15-min demand spike near contract demand | 1 | 1 |

Detection requires the expected detective, the right channel and overlapping time. Every finding is priced in ₹/month at the plant tariff and carries its evidence window.

## 4. Measurement and verification on the twin (simulated)

IPMVP Option C, whole facility, daily resolution. Baseline: the 60-day metering-only period. Reporting: the last 30 days, all measures in place, with realistic slippage.

| Item | Value |
| --- | --- |
| Model | kWh/day = 1,645 + 532.6 × liquid_t + 6,309.9 × production_day |
| Baseline days n / effective n (lag-1 autocorrelation 0.03) | 60 / 56.8 |
| R² / CV(RMSE) / NMBE | 0.9945 / 2.9% / -0.0% |
| ASHRAE G14 daily limits | met |
| Avoided energy, reporting period | 36,589 kWh (8.5% of the adjusted baseline) |
| Avoided cost at the effective tariff | ₹2.7 lakh |
| Fractional savings uncertainty, 90% | ±14% (ASHRAE 50% rule met) |

An optional driver (heats per day) is only admitted if adjusted R² improves, its variance inflation factor is below 10 and no coefficient changes sign. Heats and tonnes are nearly collinear in a foundry, and admitting both gave a negative kWh per tonne, which an auditor would reject.

**The twin is cleaner than a real plant.** A daily CV(RMSE) of a few percent is far tighter than a real foundry would show; expect the uncertainty band to widen on site (compare the measured fit in section 1).

### Reconciliation with the Round-1 annual model

| Per 30 days | Annual model (base case) | Verified on the twin |
| --- | --- | --- |
| Energy saved | 44,937 kWh | 37,851 kWh (84%) |
| Energy-measure ₹ | ₹3.5 lakh | ₹2.8 lakh |
| ToD-aware heat scheduling | ₹2.0 lakh | Not a kWh saving. Verified from the bill ToD split: peak-band share of kVAh, before vs after (Peak energy share tile). |
| Power-factor (APFC) tuning | ₹1.4 lakh | Not a kWh saving. Verified from the monthly bill: kVAh billed vs kWh metered (billing PF tile). |

The annual model is the Round-1 base case at full, sustained adoption. The twin's reporting period keeps realistic slippage (the compressor is left on about one night in ten, holding time still varies), so whole-facility M&V verifies less kWh than the model. ToD shifting and PF correction cut the bill rather than the kWh, so they are verified from the tariff bands and the kVAh bill, not by this regression.

## 5. Scheduler (modelled)

The heat scheduler is a mixed-integer programme on 15-minute slots (scipy / HiGHS) with mould-readiness, floor-buffer, power-supply and contract-demand constraints. On the Round-1 hourly case its optimal cost equals the Round-1 dynamic programme (pass). For 2026-11-30 it moves 4 heats out of the evening peak and saves ₹7,024/day (status `optimal`, 15 ms).

## 6. Round-1 reproduction (modelled)

`engine/urjalens/annual.py` ports the Round-1 simulation and reproduces its headline exactly: base case ₹83.1 lakh/yr (15.4%), conservative ₹62.9 lakh/yr, 539,238 kWh and 388 t CO₂ a year. A test enforces it.

## 7. Automated tests

| Suite | Passed | Total | Seconds |
| --- | --- | --- | --- |
| engine | 157 | 157 | 21.1 |
| api | 639 | 639 | 28.6 |

Run at 2026-11-28 12:10 UTC on Python 3.12.3 (`python scripts/test_report.py`).

## 8. Known limitations

- All foundry operating data is simulated. No Indian plant has run UrjaLens yet; the importer for DISCOM HT load-survey files (`realdata.py`) is ready for the first one.
- The twin is less noisy than a real plant, so its M&V uncertainty is optimistic (section 4).
- A twin heat plus its tap takes a little over an hour, longer than the scheduler's 60-minute slot, so once the scheduler is adopted the twin packs heats earlier and the first heat often starts around 04:30, before the 06:00 shift. On a real site the slot length should come from the measured heat durations.
- The CBAM coverage check reads the CN heading only; it is not a customs classification. The grid emission factor is an approximate CEA value and is configurable.
- WhatsApp copy in Tamil, Hindi, Kannada and Telugu is machine-drafted and awaits native-speaker review (`docs/TRANSLATIONS.md`).
