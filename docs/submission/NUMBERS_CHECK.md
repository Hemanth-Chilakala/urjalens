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

## The warning before the melt

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Guided shift, with and without the later start | 27.9 kWh and ₹913 less, same 12 heats. A good case, not a usual one | Simulated | [paired_holds.json](../paired_holds.json), `guided` |
| Where the ₹913 comes from | ₹703 from melting outside peak hours, ₹209 from less electricity | Simulated | same, `guided.parts` |
| 120 repeats, breakdown at 07:25 | 35 warnings, all 35 paid off; 15 shifts ran late either way and get no credit | Simulated | same, `summary` |
| 540 more shifts, breakdown every 15 minutes from 06:00 to 20:45 | 173 warnings: 161 cost less, 12 cost more by at most ₹65 and got no credit | Simulated | same, `wide` |
| Median saving across all 173 warnings | ₹147 | Simulated | same, `wide.medianRs` |
| 60-minute repair at 07:25 | 28 of 30 shifts warned; median 24.7 kWh and ₹571 less | Simulated | same, `summary` |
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
| Next-day heat plan | ₹1,088 a day: 580 kWh moved out of the peak × ₹7.50 × 25% | Modelled | [api/schedule_tomorrow.json](../evidence/api/schedule_tomorrow.json) |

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
| Possible compliance equipment | ₹17 lakh, no saving credited | Assumption | same |
| Everything together | ₹32 lakh | Assumption | same |
| Energy X-Ray study | ₹25,000 | Assumption | [ENERGY_XRAY_SAMPLE.md](ENERGY_XRAY_SAMPLE.md) |
| Software | ₹6,000 a month | Assumption | [api/impact.json](../evidence/api/impact.json) |

## Tariff and carbon

| Figure | Value | Kind | Where to check |
|---|---|---|---|
| Tariff | TNERC HT Tariff I (T.O. 7 of 2026): ₹7.50 a unit, 25% more in peak hours, 5% less at night | Sourced | [TN_TARIFF_SHEET.md](TN_TARIFF_SHEET.md) |
| Demand charge | ₹608 per kVA a month, billed on at least 90% of the contract | Sourced | same |
| Grid carbon factor | 0.675 t CO₂ per MWh | Sourced | [VALIDATION.md](../VALIDATION.md), section 10 |
| Ductile iron castings, emissions the EU rule counts | 1.017 t CO₂e per tonne, against the EU default for India of 3.859 | Simulated; the default is sourced | [api/carbon_passport_last_30d.json](../evidence/api/carbon_passport_last_30d.json) |
| The same castings, all emissions | 2.172 t CO₂e per tonne | Simulated | same |

## Figures you may see in older files

The first-round pitch deck shows ₹83.1 lakh a year. It used an example tariff and is kept only as a record. We later checked our furnace model against published data, found it too generous, and corrected it. [WORKBENCH.md](../WORKBENCH.md#what-survives-a-repeat-test) shows the lab result before and after that correction.
