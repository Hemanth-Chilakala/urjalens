# UrjaLens

**Production-aware energy intelligence for India's SME factory floor.**

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB)
![FastAPI](https://img.shields.io/badge/FastAPI-API-009688)
![React](https://img.shields.io/badge/React-dashboard-61DAFB)
![Tests](https://img.shields.io/badge/tests-1085%20passing-3dcd58)
![License](https://img.shields.io/badge/License-MIT-green)

UrjaLens links every kWh to every heat in an Indian SME foundry. It tells the shift supervisor on WhatsApp, in their own language, what to switch off, when to melt and what each fix is worth in rupees. It also estimates savings against a production-adjusted baseline and produces a supplier emissions worksheet with the CBAM boundary, from the same meter stream.

It was built for the *Yuva Yodha Energy Tech Hackathon 2026* (Schneider Electric), Challenge 04: Smart Manufacturing, Industrial Energy & Process Efficiency. Round 1 was the simulation and wireframes below; the **Prototype Round** adds the working product.

## Prototype: the working product

| Part | Where | What it is |
|---|---|---|
| Engines | `engine/urjalens/` | Digital twin, heat detection, eight waste detectives, MILP heat scheduler, production-adjusted M&V (IPMVP Option C-style, ASHRAE G14 statistics), a supplier emissions worksheet with the CBAM boundary, solar and fuel-switch planner, real-data (UCI steel plant) analysis. No AI or LLM calls: every number comes from an auditable algorithm. |
| API | `api/` | FastAPI with a live demo clock, gateway ingest, WhatsApp webhook and simulator. OpenAPI docs at `/api/docs`. |
| Dashboard | `web/` | React + TypeScript, nine pages, works at phone width. |
| WhatsApp bot | `api/urjalens_api/bot/` | Deterministic bot in English, Tamil, Hindi, Kannada and Telugu: daily brief, 1-tap actions, heat log, tomorrow's plan. |
| Gateway | `gateway/` | Edge-gateway simulator that posts readings to `/api/ingest`. |

Every figure is labelled **measured**, **simulated**, **modelled** or **assumption**. The foundry data comes from a digital twin; the analytics are also run on 35,040 real meter readings from a Korean steel plant. See [docs/VALIDATION.md](docs/VALIDATION.md) for every claim and its evidence, including the checks that fail.

**Headline results.**

| Result | Value | Provenance |
|---|---|---|
| Electricity saved on the twin, production-adjusted baseline | 9.1% (±14%, 90%, regression only), over 26 complete reporting days | simulated |
| Annual bill saving on the Tamil Nadu HT-I A tariff | ₹46.9 lakh/yr (8.3%), payback 6.9 months on ₹26.5 lakh | modelled |
| Round-1 figure (illustrative kVAh tariff, kept for reproducibility) | ₹83.1 lakh/yr (15.4%) | modelled |

On a Tamil Nadu bill, power-factor tuning saves nothing while PF stays at or above 0.90, demand cuts below the 90% billing floor save nothing, and both ToD peaks fall inside a two-shift day. So the defensible saving comes from switching off idle loads, fixing air leaks, interlocking cooling pumps and shortening furnace holding. The Round-1 number is higher only because of its tariff assumptions.

Run it with Docker (one container serves the API and the dashboard):

```bash
docker build -t urjalens .
docker run --rm -p 7860:7860 urjalens      # open http://localhost:7860
```

Or for development (Python 3.11+, Node 22+):

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -e engine -e "api[dev]"
python -m pytest -q engine/tests && (cd api && python -m pytest -q)
uvicorn urjalens_api.main:app --app-dir api --port 7860
(cd web && npm ci && npm run dev)                       # http://localhost:5173
```

`python scripts/test_report.py` records a test run for the Evidence page, and `python scripts/validation_report.py` regenerates `docs/VALIDATION.md` from a running API. The design and API contracts are in [docs/DESIGN.md](docs/DESIGN.md) and [docs/API.md](docs/API.md).

---

## The problem

Industry uses roughly 35-40% of India's energy, and energy is 15-30% of production cost for foundries, forges and other energy-intensive SMEs. Most of these plants see only a monthly bill. They cannot tell how many kWh went into a tonne of good castings, or when in the day power was cheapest. The waste is mostly operational:

- furnaces held at temperature while moulds are not ready
- compressors, cooling pumps and lighting left running overnight
- compressed-air leaks
- melting scheduled into the evening Time-of-Day (ToD) peak
- power factor drifting under kVAh billing

Three recent changes make this urgent: mandatory ToD tariffs for commercial and industrial consumers, the EU Carbon Border Adjustment Mechanism (definitive phase from January 2026; for iron and steel articles it covers chapter-73 headings 7301-7311, 7318 and 7326, which include cast pipe fittings, 7307, but not most other castings), and buyers asking suppliers for Scope 1 and 2 data.

## How UrjaLens works

UrjaLens runs a **Measure -> Understand -> Act -> Verify -> Report** loop:

| Stage | What it does |
|---|---|
| Measure | Clamp-on retrofit kit: one main-incomer meter, 8 wireless CT sensors on the largest loads, and a 4G edge gateway. |
| Understand | Load disaggregation and heat-level specific energy consumption (kWh per tonne by grade, shift and crew). |
| Act | Waste detectors priced in rupees, a constraint-aware ToD heat scheduler, and three ranked actions a day on WhatsApp. |
| Verify | A production-adjusted whole-facility baseline (IPMVP Option C-style regression with ASHRAE Guideline 14 statistics) plus sub-meter engineering estimates per measure, so savings can be checked and, after third-party verification, used for pay-from-savings financing. |
| Report | Supplier emissions worksheet per product: CBAM embedded emissions (direct + relevant precursors) with electricity reported separately for the buyer's Scope 3. |

![System architecture](diagrams/architecture.png)

## Round 1: what the simulation showed

The figures in this section are the Round-1 submission's, on its illustrative kVAh tariff with a single evening peak. They are reproduced exactly by `engine/urjalens/annual.py`. The prototype's Tamil Nadu figures are above.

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

Round 1 solved it exactly with dynamic programming over (hour, heats poured). The prototype uses a MILP on 10-minute slots with the measured heat cycle and per-slot furnace power, and checks it against this DP.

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
├── engine/  api/  web/  gateway/     # Prototype: engines, API + bot, dashboard, gateway simulator
├── scripts/                         # test_report.py, validation_report.py
├── docs/                            # DESIGN, API contract, VALIDATION report, TRANSLATIONS review sheet
├── data/public/                     # UCI steel-plant dataset (CC BY 4.0)
├── Dockerfile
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

- The Round-1 script reproduces `results.json` exactly, and `engine/urjalens/annual.py` reproduces its headline numbers; a test enforces it.
- The prototype has 1,085 automated tests (engine, API and WhatsApp bot); results are in `docs/test_report.json`.
- The foundry data is simulated. Plant parameters and tariffs are illustrative of an HT industrial foundry consumer in Tamil Nadu, and state tariffs vary. The analytics were also run on real meter data (UCI steel plant), where the whole-facility M&V fit **does not** meet ASHRAE limits without a production driver; [docs/VALIDATION.md](docs/VALIDATION.md) explains why that is the case for collecting a heat log.

## Roadmap

1. A pilot on a real foundry: replay its DISCOM load-survey data (the importer is in `engine/urjalens/realdata.py`), then install the retrofit kit.
2. Production transport: AWS IoT Core (MQTT/TLS) into the same ingest handler, TimescaleDB for time series.
3. Native-speaker review of the WhatsApp copy, then the Meta WhatsApp Cloud API with a business number.
4. Third-party verification of the Carbon Passport method.

## Author

Hemanth Chilakala, B.Tech Electronics & Computer Engineering, Amrita Vishwa Vidyapeetham, Bengaluru.

## License

Released under the [MIT License](LICENSE).
