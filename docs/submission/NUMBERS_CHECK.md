# Where each figure comes from

Every main figure in the deck, the write-up, the film and the README, with the file you can open to check it. All of them are from the prototype with its clock fixed at 28 November 2026, 20:05 IST. The build they came from is named at the top of [VALIDATION.md](../VALIDATION.md).

**What the kinds mean**

- **Simulated:** the figure comes from our made-up foundry.
- **Modelled:** it comes from a calculation with stated assumptions, such as the yearly model.
- **Measured:** it comes from real public meter data, not from a foundry using UrjaLens.
- **Sourced:** it comes from a published tariff, price list or regulation.
- **Assumption:** we chose it.

Files named `api/…` are in [docs/evidence/api](../evidence/api/).

## What it could save in a year

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Middle estimate of the yearly saving | ₹29.8 lakh, 5.5% of the bill | Modelled | [api/impact.json](../evidence/api/impact.json), `monte_carlo` |
| Range that holds 8 in 10 of 5,000 modelled cases | ₹27.8 to 31.7 lakh | Modelled | same |
| Months to earn back ₹32 lakh, middle estimate | 13.2 (8 in 10 cases: 12.4 to 14.2) | Modelled | same |
| Electricity and CO₂ avoided, middle estimate | 3,48,136 kWh and 235 t CO₂ a year | Modelled | same |
| If every fix is kept up all year | ₹33.7 lakh, 6.1% of the bill, 3,86,958 kWh, 261 t CO₂; 11.6 months | Modelled | [api/impact.json](../evidence/api/impact.json), `tn` and `payback_scenarios` |
| If half of that arrives | ₹16.9 lakh; 23.8 months | Modelled | same, `payback_scenarios` |
| Paying only for the kit and the repairs, ₹15 lakh | 6.2 months middle, 5.5 every fix, 11.2 half | Modelled | same; the middle figure is worked out on the Impact page |
| Modelled cases that pay back within 12 months | 1.8% | Modelled | same, `monte_carlo` |
| Yearly bill before any fix | ₹5.52 crore | Modelled | same, `tn` |
| Cooling pumps, if every fix is kept up | ₹10.5 lakh a year | Modelled | same, `measures` |
| Machines left on after the shift | ₹9.6 lakh a year | Modelled | same |
| Air-leak repairs | ₹5.1 lakh a year | Modelled | same |
| Shorter holds and lid repair (assumes no extra waiting while empty) | ₹4.9 lakh a year | Modelled | same |
| Planning heats away from peak hours | ₹3.6 lakh a year | Modelled | same |
| Power-factor tuning | ₹0 | Modelled | same |
| Cooling, if coil cooling must run 2, 4 or 6 hours after the last heat | Cooling line ₹10.47, 9.45 or 8.42 lakh; every-fix total ₹33.7, 32.7 or 31.7 lakh. A sensitivity, not an operating instruction: the furnace maker's written limit decides | Modelled | same, `cooling_after_run` |

### Rooftop solar, a separate next step

Never added to the ₹29.8 lakh or the 235 t.

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Size tested | 350 kWp, at the assumed roof limit | Modelled | [api/renewables.json](../evidence/api/renewables.json), `selected` |
| Used on site | 86.4% of what it makes | Modelled | same |
| Saving and payback | ₹34.3 lakh a year, 4.3 years, on ₹1.47 crore, with an assumed ₹3 a unit for exported power | Modelled | same |
| CO₂ | 292.5 t a year, on the power used on site | Modelled | same |

## The warning before the melt

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Forecast on the phone, before the shift runs | about 33 kWh and ₹944 less | Simulated | [paired_holds.json](../paired_holds.json), `guided.forecast` |
| Guided shift, with and without the later start (the result) | 27.9 kWh and ₹913 less, same 12 heats. A good case, not a usual one | Simulated | same, `guided` |
| Where the ₹913 comes from | ₹703 from melting outside peak hours, ₹209 from less electricity | Simulated | same, `guided.parts` |
| 120 repeats, breakdown at 07:25 | A warning in 35 shifts, first one taken, all 35 cost less; 15 shifts ran late either way and get no credit | Simulated | same, `summary` |
| 540 more shifts, breakdown every 15 minutes from 06:00 to 20:45 | A warning in 173 shifts, first one taken: 161 cost less, 12 cost more by at most ₹65 and got no credit | Simulated | same, `wide` |
| Median saving across the 173 warned shifts | ₹147 | Simulated | same, `wide.medianRs` |
| Repair estimated at 60 minutes, from 07:25 (actual 49 to 82) | 28 of 30 shifts warned; median 24.7 kWh and ₹571 less | Simulated | same, `summary` |
| Possible outcomes tried for each warning | 400 | Assumption | [WORKBENCH.md](../WORKBENCH.md) |

## What the simulated plant recorded

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Longest wait on 28 November, heat 2 | 36 minutes against a normal 7 | Simulated | [api/heat_detail_lead.json](../evidence/api/heat_detail_lead.json) |
| Electricity in that heat | 924 kWh, or 625 kWh per tonne of liquid iron against a target of 600 | Simulated | same |
| Cost of the extra wait | ₹455 for that heat; about ₹2,367 a month at the rate such delays came up in the four weeks before | Simulated | [api/overview.json](../evidence/api/overview.json), `lead_heat` |
| Site electricity per tonne of good castings | 1,469 to 1,385 kWh, 5.7% less; 33 production days before, 12 after | Simulated | [VALIDATION.md](../VALIDATION.md), headline table |
| Saving against expected use | 17,546 kWh over 16 usable days, 8.7%. On production days alone, 5.9%, because 4 of the 16 days had no production | Simulated | [api/mv.json](../evidence/api/mv.json) |
| Range of that saving, from the regression only | 17,007 to 18,086 kWh | Simulated | same |
| Value of that saving | ₹1,44,361 over the 16 days | Simulated | same, `money` |
| Days left out | 13 of 29: 12 with a detected heat that could not be matched to a weight, 1 with a gap in the meter record | Simulated | same, `uncounted_days` |
| Error on days the method had not seen | 0.57% | Simulated | same, `holdout` |
| Heats found from the power trace | 99.8% of 1,211 heats found; 99.7% of what it called a heat was one | Simulated | [api/validation.json](../evidence/api/validation.json) |
| Next-day heat plan | ₹1,088 on one simulated next day: 580 kWh moved out of the peak × ₹7.50 × 25%, against the same plan with the tariff ignored. Not a daily habit | Modelled | [api/schedule_tomorrow.json](../evidence/api/schedule_tomorrow.json) |
| Factory Lab shift, against the whole plant | The lab's one shift uses 12,395 kWh for 11.34 t of good castings. It is a shorter browser simulation of one shift, so do not compare it with the plant's 1,469 kWh per tonne | Simulated | Factory Lab, **Whole day** at the end of the guided story (seed 7) |

## Real data

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Air leaks found, 2020 data the rule was built on | 4 of 4 | Measured | [AIR_LEAK_STUDY.md](../AIR_LEAK_STUDY.md) |
| Air leaks found, 2022 data it had never seen | 0 of 2. The rule is not switched on in the product | Measured | same |
| Savings method on a Korean steel plant | Missed. Error 37.9% on the data it was fitted to and 27.95% on unseen days; the limit is 25% | Measured | [VALIDATION.md](../VALIDATION.md), section 1 |

## Peak melting: two tests on simulated days

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| First test on new days | Failed. It claimed a saving on 40 of 63 days when the plant had no choice | Simulated | [PEAK_HOLDOUT.md](../PEAK_HOLDOUT.md) |
| Second test, new rule and fresh days | Passed. It asked on 208 of 210 days when a cheaper time was possible, and on 0 of 88 days without peak melting | Simulated | same |
| Days it asked when less than ₹500 could have been saved | 60 of 268. The finding is a question, so its rupees enter no total | Simulated | same |

## Costs

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Starter kit | ₹1,60,090 at list price; about ₹3 lakh installed | Sourced; installed cost is an assumption | [HARDWARE_BOM_AND_INSTALLATION.md](HARDWARE_BOM_AND_INSTALLATION.md) |
| Full kit | ₹5,15,603 at list price; about ₹7 lakh installed | Sourced; installed cost is an assumption | same |
| Repairs and controls that earn the saving | ₹8 lakh | Assumption | [api/impact.json](../evidence/api/impact.json), `capex` |
| Possible compliance equipment | ₹17 lakh: a detuned capacitor panel ₹6 lakh and a harmonic filter ₹11 lakh, the filter only if the measured harmonics need it. No saving credited | Assumption | same; [HARDWARE_BOM_AND_INSTALLATION.md](HARDWARE_BOM_AND_INSTALLATION.md) |
| Everything together | ₹32 lakh | Assumption | same |
| Energy X-Ray study, the first step | ₹25,000, no hardware. The plant can stop after it | Assumption | [ENERGY_XRAY_SAMPLE.md](ENERGY_XRAY_SAMPLE.md) |
| Software | ₹6,000 a month | Assumption | [api/impact.json](../evidence/api/impact.json) |
| Late moulds alone, per month | about ₹2,367. This alone does not pay the fee; renewal has to be earned by the next-day plan and by savings that last | Simulated | [api/overview.json](../evidence/api/overview.json), `lead_heat` |
| Devices at list price, per plant | ₹1,60,090 Starter, ₹5,15,603 Full. List prices, not Schneider revenue or an installation quote | Sourced | [HARDWARE_BOM_AND_INSTALLATION.md](HARDWARE_BOM_AND_INSTALLATION.md) |

## Tariff and carbon

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Tariff | TNERC HT Tariff I (T.O. 7 of 2026): ₹7.50 a unit, 25% more in peak hours, 5% less at night | Sourced | [TN_TARIFF_SHEET.md](TN_TARIFF_SHEET.md) |
| Demand charge | ₹608 per kVA a month, billed on at least 90% of the contract | Sourced | same |
| Grid carbon factor | 0.675 t CO₂ per MWh, FY 2025-26 | Sourced | [CEA CO₂ Baseline Database, Version 22.0, Table S](https://cea.nic.in/api/cdm-report-version/view-pdf/en/82); [VALIDATION.md](../VALIDATION.md), section 10 |
| Ductile iron castings, emissions the EU rule counts | 1.017 t CO₂e per tonne, against the EU default for India of 4.320 for CN 7307 19 90 ([SOURCES_R2.md](SOURCES_R2.md), section 2) | Simulated; the default is sourced | [api/carbon_passport_last_30d.json](../evidence/api/carbon_passport_last_30d.json) |
| The same castings, all emissions | 2.172 t CO₂e per tonne | Simulated | same |

## Market

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Foundries in India | about 5,000, 90% of them MSMEs | Sourced | [Institute of Indian Foundrymen, profile of the industry](https://foundryinfo-india.org/profile_of_indian.aspx) |
| Foundries in the Coimbatore cluster | about 535 | Sourced | [TERI (2015), Cluster profile: Coimbatore foundries](https://sameeeksha.org/pdf/clusterprofile/coimbatore-foundry-cluster.pdf), printed page 1 |
| Energy of an induction foundry | about 1,000 to 1,200 kWh per tonne of good castings. Our simulated plant, at 1,469 and 1,385, is above this range | Sourced | same, printed page 5 |

How many of those foundries melt by induction on an HT supply is not known to us.

## Figures you may see in older files

The first-round pitch deck shows ₹83.1 lakh a year. It used an example tariff and is kept only as a record. We later checked our furnace model against published data, found it too generous, and corrected it. [WORKBENCH.md](../WORKBENCH.md#what-survives-a-repeat-test) shows the lab result before and after that correction.
