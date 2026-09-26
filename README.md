# UrjaLens

**Production-aware energy intelligence for India's SME factory floor.**

UrjaLens links every kWh to every heat in an Indian SME foundry. It tells the shift supervisor on WhatsApp, in their own language, what to switch off, when to melt and what each fix is worth in rupees. It also produces verified savings and CBAM-ready carbon data from the same meter stream.

This repository contains the working **digital-twin simulation** that quantifies the benefit, plus the system architecture and UX wireframes. It was built for the *Yuva Yodha Energy Tech Hackathon 2026* (Schneider Electric), Challenge 04: Smart Manufacturing, Industrial Energy & Process Efficiency.

![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB)
![NumPy](https://img.shields.io/badge/NumPy-simulation-013243)
![Matplotlib](https://img.shields.io/badge/Matplotlib-charts-11557c)
![License](https://img.shields.io/badge/License-MIT-green)

---

## The problem

Industry uses roughly 35-40% of India's energy, and energy is 15-30% of production cost for foundries, forges and other energy-intensive SMEs. Most of these plants see only a monthly bill. They cannot tell how many kWh went into a tonne of good castings, or when in the day power was cheapest. The waste is mostly operational:

- furnaces held at temperature while moulds are not ready
- compressors, cooling pumps and lighting left running overnight
- compressed-air leaks
- melting scheduled into the evening Time-of-Day (ToD) peak
- power factor drifting under kVAh billing

Three recent changes make this urgent: mandatory ToD tariffs for commercial and industrial consumers, the EU Carbon Border Adjustment Mechanism (definitive phase from January 2026, covering iron and steel castings), and buyers asking suppliers for Scope 1 and 2 data.

## How UrjaLens works

UrjaLens runs a **Measure -> Understand -> Act -> Verify -> Report** loop:

| Stage | What it does |
|---|---|
| Measure | Clamp-on retrofit kit: one main-incomer meter, 8 wireless CT sensors on the largest loads, and a 4G edge gateway. |
| Understand | Load disaggregation and heat-level specific energy consumption (kWh per tonne by grade, shift and crew). |
| Act | Waste detectors priced in rupees, a constraint-aware ToD heat scheduler, and three ranked actions a day on WhatsApp. |
| Verify | IPMVP Option B baseline, so savings can be verified and used for pay-from-savings financing. |
| Report | Carbon Passport: per-product Scope 1 + 2 emissions in CBAM and buyer formats. |

![System architecture](diagrams/architecture.png)

## What the simulation shows

`prototype/urjalens_sim.py` models a typical SG-iron export foundry at 15-minute resolution (the interval DISCOMs use for maximum demand) over a full year:

- 3,510 t/yr of good castings
- twin-track 1.5 t induction furnace (1,200 kW)
- 12 heats per day, two shifts (06:00-22:00)
- kVAh and ToD tariff

It applies six measures **cumulatively**, crediting each only with its incremental saving, so nothing is counted twice. The heat schedule is produced by an optimiser, not chosen by hand. Tonnage, shift hours and the number of heats stay the same in every scenario.

| Metric | Baseline | With UrjaLens |
|---|---|---|
| Electricity per tonne of good castings | 1,510 kWh | 1,357 kWh |
| Annual energy bill | Rs 5.39 crore | Rs 4.56 crore |
| Evening-peak share of energy | 29.4% | 6.7% |
| Carbon intensity (t CO2 / t good castings) | 1.10 | 0.99 |

| Scenario | kWh saved | Bill saved | CO2 avoided | Payback on Rs 26.5 L capex |
|---|---|---|---|---|
| Base case | 539,238 (10.2%) | Rs 83.1 L (15.4%) | 388 t/yr | 3.9 months |
| Conservative (about half the operational gains realised) | 371,991 (7.0%) | Rs 62.9 L (11.7%) | 268 t/yr | 5.1 months |

Savings by measure (base case):

| # | Measure | kWh / yr | Rs / yr |
|---|---|---|---|
| 1 | Switch off idle loads after shift | 127,286 | 10.05 L |
| 2 | Compressed-air leak index and repair (30% -> 10% leaks) | 60,952 | 5.77 L |
| 3 | Cooling-pump interlock with furnace + VFD | 140,400 | 11.54 L |
| 4 | Furnace holding-time, lid and charge-prep alerts (650 -> 615 kWh/t) | 189,000 | 15.17 L |
| 5 | ToD-aware heat scheduling | 21,600 | 23.78 L |
| 6 | Power-factor (APFC) tuning (0.95 -> 0.985) | - | 16.79 L |

The result is robust to tariff design. With a mild ToD spread (solar hours x0.95, peak x1.10) the package still saves Rs 72.3 L (13.5%).

![Savings by measure](prototype/charts/savings_by_measure.png)
![Load profile](prototype/charts/load_profile.png)

### The heat scheduler

For each production day, the scheduler chooses the hour each heat starts in, to minimise tariff cost subject to these constraints:

- the same number of heats, so throughput is preserved
- a heat can only be poured into moulds that are ready (moulds are produced at a steady rate, with an overnight carry-over stock)
- ready moulds waiting on the floor cannot exceed the buffer space
- at most one heat at a time per furnace power supply

It is solved exactly with dynamic programming over (hour, heats poured). A MILP formulation of the same model is the planned extension for plants with several furnaces or grade changeovers.

## Project structure

```
urjalens/
├── prototype/
│   ├── urjalens_sim.py              # Digital-twin simulation, heat scheduler, savings and carbon model
│   ├── results.json                 # Full output of the last run (baseline, per-measure, scenarios)
│   ├── carbon_passport_sample.json  # Sample per-product carbon output
│   └── charts/                      # Charts generated by the simulation
├── diagrams/
│   ├── architecture.html            # Source of the architecture diagram
│   └── architecture.png
├── wireframes/                      # Static UX mockups (HTML source + rendered PNG)
│   ├── dashboard.*                  # Plant-manager dashboard
│   ├── whatsapp.*                   # Bilingual Tamil/English WhatsApp bot
│   └── onboarding.*                 # "Energy X-Ray in 7 days" deployment flow
├── requirements.txt
└── LICENSE
```

## Quickstart

Prerequisites: Python 3.10 or newer.

```bash
git clone https://github.com/Hemanth-Chilakala/urjalens.git
cd urjalens
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python prototype/urjalens_sim.py
```

The script prints the baseline, the optimised heat schedule, per-measure savings, the conservative case and the tariff sensitivity. It rewrites `prototype/results.json`, `prototype/carbon_passport_sample.json` and the charts in `prototype/charts/`.

## Changing the assumptions

Every plant, tariff, carbon and cost parameter lives in the `ASSUMPTIONS` dictionary at the top of `urjalens_sim.py`, with a comment on each value. Change a number and re-run; a full run takes about two seconds.

| Group | Examples |
|---|---|
| `plant` | heats per day, tonnes per heat, casting yield, furnace power |
| `baseline` | furnace kWh/t, heat start hours, compressor leak share, power factor |
| `urjalens` / `urjalens_conservative` | the improved values for each measure |
| `tariff` | energy rate (Rs/kVAh), ToD multipliers, demand charge |
| `scheduler` | overnight mould stock, mould buffer, shift window |
| `carbon` | grid emission factor, Scope 1 sources |
| `commercials` | kit capex, subscription, retrofit capex |

## Verification

- Tested with Python 3.14.5, NumPy 2.5.1 and Matplotlib 3.11.0 on Windows 11. Repeated runs reproduce `results.json` exactly.
- There is no automated test suite yet.
- The simulation has **not** been validated against real plant meter data. Plant parameters and tariffs are illustrative of an HT industrial foundry consumer in Tamil Nadu or Gujarat, and state tariffs vary. Validating against real or replayed 15-minute meter data from a partner foundry is the next milestone.
- The wireframes are static design mockups, not a working application.

## Roadmap

1. Run the scheduler and waste detectors on real or replayed meter data.
2. Edge gateway ingestion (Modbus -> MQTT) and a time-series store.
3. WhatsApp bot (Tamil and Hindi) with a one-tap action loop, and a web dashboard.
4. M&V baseline model with reported CV(RMSE), and a Carbon Passport PDF export in the CBAM communication format.

## Author

Hemanth Chilakala, B.Tech Electronics & Computer Engineering, Amrita Vishwa Vidyapeetham, Bengaluru.

## License

Released under the [MIT License](LICENSE).
