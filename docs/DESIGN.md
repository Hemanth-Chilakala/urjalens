# UrjaLens prototype: design

This document is the single source of truth for how the Prototype Round build is put together. Every module is built against the contracts here. When the code and this document disagree, fix one of them; don't leave them diverged.

## 1. What we are building and why

Round 1 was judged on an idea, a simulation and wireframes. The Prototype Round needs **a working product that a judge can click through**, backed by **evidence**. The Round-1 rubric, which we assume carries over, weights:

| Criterion | Weight | What wins it |
|---|---|---|
| Impact & measurability | 25% | Savings against a stated baseline, verified with IPMVP / ASHRAE Guideline 14 statistics, with a P10–P90 range and a run on **real meter data** |
| Problem & idea quality | 20% | Indian SME specifics: ToD tariffs, kVAh billing, mould-constrained melting, WhatsApp in local languages |
| Architecture & design | 20% | A clean, real pipeline (gateway → ingest → store → engines → API → dashboard and WhatsApp), tested |
| Feasibility & affordability | 20% | Off-the-shelf hardware, cheap cloud, the solution running end to end |
| Sustainability | 15% | Carbon Passport, a renewables and fuel-switch planner, water |

### Non-negotiable principles

1. **Label every number honestly.** Every figure the UI shows comes from one of four sources: `simulated` (digital twin), `measured` (real data), `modelled` (annual model) or `assumption` (config). The API returns this provenance and the UI shows it as a small tag. No placeholder content, no lorem ipsum, no fake logos.
2. **Keep one source for each number.** Plant parameters live only in `engine/urjalens/config.py`. The annual model must reproduce the Round-1 headline numbers exactly (base case ₹83.1 L/yr, 15.4%; conservative ₹62.9 L/yr, 11.7%; 1,510 → 1,357 kWh/t; 388 t CO₂). A test enforces this.
3. **Be deterministic.** Every random process takes a seed, and the demo dataset is the same on every build.
4. **Keep the core free of AI and LLM calls.** The engines are transparent algorithms (signal processing, MILP, regression) that judges can audit. That is a feature: no black boxes in a savings claim.
5. **Make it work offline and run in one command.** `docker build` → `docker run` gives the full app. A local developer run needs only Python and Node.

## 2. Repository layout

```
urjalens/
├── engine/                     # Python package `urjalens` (pip install -e engine)
│   ├── pyproject.toml
│   ├── urjalens/
│   │   ├── config.py           # all plant parameters, tariff, practices (single source)
│   │   ├── model.py            # domain types and DataFrame schemas (shared contract)
│   │   ├── tariff.py           # ToD bands, kWh/kVAh energy charge, MD floor, PF rule, monthly bill
│   │   ├── annual.py           # annual model: TN scenario + Round-1 reproduction (port of prototype/urjalens_sim.py)
│   │   ├── cycle.py            # heat physics shared by twin and scheduler; planning heat cycle + profile
│   │   ├── uncertainty.py      # Monte Carlo P10/P50/P90 + tornado on the annual model
│   │   ├── twin.py             # digital twin: 1-min multi-channel data, heat log, ground truth
│   │   ├── store.py            # SQLite time-series store (wide 1-min table + entities)
│   │   ├── heats.py            # heat detection from furnace power signature
│   │   ├── detectives.py       # waste detectives -> ranked Findings
│   │   ├── scheduler.py        # MILP heat scheduler (scipy/HiGHS) + DP cross-check
│   │   ├── mv.py               # whole-facility baseline, data gate, estimated savings, fit statistics
│   │   ├── carbon.py           # per-heat / per-product emissions, CBAM passport
│   │   ├── renewables.py       # rooftop-solar sizing, green open access, fuel switch
│   │   ├── realdata.py         # UCI steel dataset loader + validation; load-survey importer
│   │   └── cli.py              # python -m urjalens <build-demo|validate|report>
│   └── tests/
├── api/                        # FastAPI app, package `urjalens_api`
├── web/                        # React + Vite + TypeScript dashboard
├── gateway/                    # edge gateway simulator (streams readings to /api/ingest)
├── data/public/                # public datasets we redistribute (with licence + attribution)
├── prototype/                  # Round-1 simulation, kept as-is so Round-1 numbers stay reproducible
├── diagrams/  wireframes/      # Round-1 artefacts
├── docs/                       # this file, methodology, validation report
└── Dockerfile
```

## 3. Stack decisions

| Decision | Choice | Why |
|---|---|---|
| Engine language | Python ≥ 3.11 (tested on 3.12 and 3.14) | Numeric ecosystem; the Round-1 sim is Python |
| Optimiser | `scipy.optimize.milp` (HiGHS) | A real MILP solver with no extra binary; installs everywhere |
| Data frames | pandas + numpy | |
| Store | SQLite (WAL) via stdlib `sqlite3` behind a `Store` class | Zero ops for the prototype. The schema mirrors a TimescaleDB hypertable, which is the production target, so moving is a driver swap. |
| Ingest transport | HTTPS JSON batches to `POST /api/ingest` | The same payload a gateway publishes on MQTT. Production uses AWS IoT Core (MQTT/TLS) → the same handler. An HTTP bridge keeps the free-tier demo reliable. |
| API | FastAPI + pydantic v2 | Typed contract and auto OpenAPI docs that judges can open at `/api/docs` |
| Frontend | React 18 + Vite + TypeScript, Tailwind CSS, Recharts | Fast, typed, product-quality UI. Built to static files served by FastAPI, so there is one deployable unit. |
| PDF | reportlab | Pure Python Carbon Passport PDF |
| WhatsApp | Meta WhatsApp Cloud API (free test number) + an in-app phone simulator | Judges can't be added as test recipients, so the in-app simulator runs the **same** bot code path |
| Hosting | One Docker image, `$PORT`-aware (Hugging Face Spaces or Render) | Free; a single container |

Things we deliberately leave out: LLM calls in the core, Kubernetes, microservices, and auth beyond an ingest API key. Note that Amazon Timestream for LiveAnalytics is closed to new customers, so production docs say **TimescaleDB on RDS/EC2** for time series, with AWS IoT Core for transport.

## 4. The demo plant

The plant is **Sri Murugan Castings, Coimbatore** (fictional; the same plant as the Round-1 wireframes). It is a grey and SG-iron foundry with a twin-track 1.5 t induction furnace on one 1,200 kW power supply, running 2 shifts (06:00–22:00) and 6 production days a week, and it exports cast fittings to the EU. All parameters are in `config.py`.

### Metering (what the retrofit kit measures)

There is one incomer meter (kW, kvar, PF) and 8 CT channels, held as a wide 1-minute table with one column per channel, in kW:

| Column | Load |
|---|---|
| `furnace` | Induction furnace power supply |
| `sand_plant` | Sand plant + moulding line |
| `fettling` | Fettling + shot blast |
| `dust_collector` | Dust collector |
| `compressor` | Screw compressor(s) |
| `cooling` | Cooling-tower fan and pumps for the furnace coil |
| `lighting` | Shop lighting + fans |
| `office` | Office, misc |
| `incomer_kw` | Main incomer kW (= sum of channels + an unmetered residual of about 2%) |
| `incomer_kvar` | Main incomer reactive power, which sets PF |

**Where the meters go in a pilot.** The PowerTag Rope goes on the 50 Hz input of the furnace converter, only where that input is 480 V or less (its data sheet: 173 to 480 V between phases). Above 480 V the furnace needs a different meter, with its own price, chosen in the study. Harmonic compliance is judged at the point of common coupling on the HT side, by a class A power-quality meter, not at the low-voltage incomer. Details: [HARDWARE_BOM_AND_INSTALLATION.md](submission/HARDWARE_BOM_AND_INSTALLATION.md) §2.4.

The timestamp index is tz-aware `Asia/Kolkata`, 1-minute, left-labelled (the value is the average kW over [ts, ts+1min)).

### Tariff

The plant is in Coimbatore, so the live product (twin, scheduler, detectives, Overview, M&V valuation, Monte Carlo, the annual primary scenario, bot, PDF) uses the `TN_HT_2025_26` preset in `config.py`:

- **Energy:** ₹7.50/kWh, billed in **kWh**, HT-I A industrial (TNERC tariff order effective 1 Jul 2025; no 2026 increase announced, The Hindu, 25 Jun 2026).
- **ToD bands:** 06:00–10:00 and 18:00–22:00 peak ×1.25; 22:00–05:00 night ×0.95; other hours ×1.00. Confirm against the current TNERC order.
- **Demand:** ₹608/kVA/month on max(recorded 15-min MD, 90% of sanctioned demand). With 1,900 kVA sanctioned the floor is 1,710 kVA.
- **PF:** no kVAh billing. Assumption: a penalty applies when the monthly average PF is below 0.90, at 1% of the energy charge per 0.01 below. No incentive.

`Tariff` holds a band list `(band, start_hour, end_hour, multiplier)` covering 0–24 h, a billing unit (`kWh` or `kVAh`), the demand floor share and the PF threshold. `ROUND1_TARIFF` is the Round-1 illustrative tariff (kVAh billing, solar 09–17 ×0.90, peak 18–22 ×1.20, ₹600/kVA on recorded MD, no floor). It is used **only** by `annual.round1_results`, together with the Round-1 grid EF of 0.72 t/MWh (`config.round1_config`).

The honest consequences are kept: the PF/APFC measure is worth about ₹0 on a TN bill while PF stays ≥ 0.90; demand reductions below the 1,710 kVA floor save nothing; ToD scheduling is worth less because both peaks fall inside the two-shift day.

## 5. Digital twin (`twin.py`)

`generate(cfg, days=120, end_date=date, seed=42) -> TwinDataset` produces:

- `readings`: the wide 1-min DataFrame above (120 days × 1,440 = 172,800 rows).
- `heat_log`: what operators log (panel or a 10-second WhatsApp entry): `heat_no, date, grade, tonnes_tapped, logged_at` (the approximate tap time, ±5 min of noise). This is all a real plant would give us.
- `truth_heats`: the ground truth for each heat (start, melt_end, tap, kwh, hold_min), **used only by tests and the validation page** to score heat detection.
- `events`: injected ground-truth waste events (type, start, end, channel, kW), used to score the detectives.
- `phases`: the adoption timeline below.

### Timeline (120 days ending at `end_date`)

| Days | Phase | Behaviour |
|---|---|---|
| 1–60 | `baseline` | Kit installed and measuring only. Baseline practices: compressor left on 24 h, cooling pumps 24 h, PF 0.95 with APFC stage failures, long holding, heats following the shift into the evening peak. |
| 61–90 | `adoption` | Measures adopted one by one (dates in config): idle switch-off d61, APFC fix d64, leak repair d68, cooling interlock + VFD d72, furnace practice improving linearly d61→d85, ToD scheduler from d78. |
| 91–120 | `reporting` | All measures in place, with realistic slippage: about 1 night in 10 the compressor is left on, holding time is still variable. This is the M&V reporting period. |

**Heat placement.** Before scheduler adoption, heats target the configured start hours and are packed backwards with the existing +90-min spill (so some baseline heats start before 06:00). From scheduler adoption the twin follows the scheduler's **MILP plan** for that day's heat count (`twin.scheduler_plan_minutes`, cached per count). Heats are placed forward from the plan starts, 0–7.5 min late, and never before 06:00. A long heat pushes later heats back, so an overrun can spill past 22:00 (about 22:30 at most). All of {10, 11, 12, 13} heats fit.

### Stochastic realism (seeded)

- Sundays are non-production days.
- Heats per production day are drawn from {10: 0.1, 11: 0.2, 12: 0.5, 13: 0.2}.
- 1.40–1.50 t tapped per heat.
- Grade mix is 60% FG260 grey and 40% SG500-7.
- The furnace signature for each heat is:
  1. ramp-up 2–3 min;
  2. melt at 1,120–1,200 kW until the melt energy is delivered. Melt kWh/t depends on grade (grey 560, SG 585); the first heat of the day adds +8% (cold crucible); lid-open adds +2–4%.
  3. hold at 120–220 kW for the holding time. Baseline holding is lognormal with a median of 14 min and a long tail to 45 min when moulds aren't ready; after adoption the median is 7 min.
  4. tap and power off for 4–8 min.
  
  The total per heat must land the annual liquid-metal SEC near config values (baseline ≈ 650, after ≈ 615 kWh/t). Tune holding and loss terms to hit them within ±2%.
- The compressor load/unload cycles: about 40 kW loaded, 8 kW unloaded, with duty driven by demand + leaks. At night, in baseline, it cycles on leaks alone, which is the leak-index signal.
- Cooling runs 24 h at 30 kW in baseline. After the interlock it follows the furnace + after-run at 24 kW (VFD).
- Lighting runs at 25 kW in shift and 12 kW at night in baseline (5 kW after).
- PF is baseline 0.95, and 3–4 multi-day episodes of 0.91–0.93 (a failed APFC stage) are injected as events. It is 0.985 after the fix.
- Fixed loads (sand, fettling, dust, office) follow their windows with ±5% minute noise and short breaks (lunch 12:30–13:00 drops sand and fettling).
- Injected events for the detectives include: the compressor left on over a Sunday, baseline air leaks during the next production shift, the cooling pump left on overnight in the reporting period, one heat held 45 min, APFC failures, and one 15-min demand spike near contract demand (two loads started together, at 06:00 or later while the sand plant runs).
- The heat physics (melt with charging and sampling pauses, hold, tap) lives in `cycle.py`, shared by the twin and the scheduler's planning cycle.

## 6. Engines

Each engine is a pure function of DataFrames + config. Engines do not touch the store; the API layer loads data and calls them.

### 6.1 Heat detection (`heats.py`)
`detect_heats(furnace_kw: Series, cfg) -> DataFrame` uses a hysteresis state machine on furnace kW: OFF (< 40 kW) → MELT (> 50% of rated) → HOLD (40 kW ≤ p ≤ 35% of rated, after a melt) → OFF ends the heat. It ignores blips shorter than 3 min and merges re-melts (a dip into HOLD then back to MELT within the same heat). Output columns: `heat_id, start, melt_end, end, kwh, kwh_melt, kwh_hold, hold_min, peak_kw`.

`match_heat_log(detected, heat_log)` matches each logged heat to the detected heat whose `end` is nearest `logged_at` (within 20 min, one-to-one, in order) and adds `grade, tonnes, sec_kwh_per_t`.

Validation against `truth_heats` reports precision, recall, and the median absolute kWh error (%). Target: precision and recall ≥ 0.98, kWh error < 1%.

### 6.2 Waste detectives (`detectives.py`)
`run_detectives(readings, heats, cfg, window_start, window_end) -> list[Finding]`. Each detective returns zero or more `Finding`s (see `model.py`) priced in ₹/month at the plant's tariff (billed unit and ToD rate), with evidence (time range, channel, kWh), a confidence and a `kind`: `"opportunity"` or `"risk"`. A window that starts mid-day still evaluates the whole day, so each daily occurrence is priced once over its full evidence. They are:

1. `off_shift_idle`: compressor and lighting running in non-production hours above the learned standby floor. Cooling is not an isolation candidate.
2. `compressor_leak`: the leak index (compressor energy in no-demand periods, i.e. breaks and nights, relative to the shift average) and the estimated leak %, an idle electrical-load estimate. It is priced only over production-shift minutes, because night idle running is already in `off_shift_idle`.
3. `cooling_after_run`: cooling running more than the allowed after-run after the last furnace activity. The one cooling finding: "Cooling ran X h after the last heat. Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement." It never says "isolate cooling".
4. `furnace_holding`: per-heat holding minutes and kWh beyond target, plus SEC vs the grade benchmark and cold-start penalty.
5. `peak_melting`: heats in a ToD peak band (TN: 06–10 and 18–22), with the ₹ cost of not shifting them (links to the scheduler).
6. `power_factor`: PF below 0.96 and APFC stage failure (a step change in kvar). The PF target is the configured after-practice PF (0.985). On kVAh billing it prices the kVAh penalty. On the TN kWh tariff it is info-level: ₹0 while the day's PF ≥ 0.90 ("no TN charge until PF < 0.90; raises kVA and losses"), else the PF-rule penalty.
7. `max_demand`: a 15-min block over 90% of contract demand. This is a **risk**, not an opportunity: the block already set this month's recorded MD. It is priced as `(spike − max(other-day MD this billing month, floor × sanctioned)) × ₹608` and labelled "demand-charge risk if repeated".
8. `anomaly`: a channel deviating from its own time-of-week profile (robust z-score > 4 for ≥ 30 min), for anything the rules above don't name.

`rank_actions(findings, k=3)` returns the top actions by ₹/month × confidence, de-duplicated by root cause. This is the "3 actions today" list.

`group_findings(findings)` makes the Actions inbox: one card per `root_cause` with `occurrences`, `first_seen`, `last_seen` and `group_ids`. A card's ₹/month is its largest member estimate, never the sum. `group_totals` sums distinct opportunity root causes into the open total and reports risks separately (`risk_rs_per_month`).

Validation against the twin's `events` gives the detection rate per event type.

### 6.3 Heat scheduler (`scheduler.py`, `cycle.py`)
This is a MILP on **10-min slots** over the planning horizon (default: the 06:00–22:00 shift). Inputs: the number of heats; the heat cycle and its per-slot power profile; the number of furnace power supplies; the slot tariff; the base (non-furnace) load profile; the contract demand (kVA) and PF; initial mould stock, mould production rate and floor buffer; and an optional solar PV profile (kW).

**Heat cycle.** `cycle.heat_cycle(cfg)` samples 600 seeded after-practice heats from the twin's own heat physics: melt at 1,120–1,200 kW with 2–4 charging/sampling pauses, the after-practice hold (lognormal, median 7 min), then a 4–8 min tap. It takes the **p75 cycle** (71 min), rounded to the nearest slot: 7 slots = 70 min. The per-slot profile is melt kW (1,160) for the melt slots, the last of them carrying the remainder, then hold kW (170), then 0 kW for the tap slot. It delivers exactly the configured kWh/heat (615 kWh/t × 1.5 t = 922.5 kWh).

- **Variables:** `y[f,t] ∈ {0,1}` (a heat starts on PS f in slot t), `g[t] ≥ 0` (grid import).
- **Constraints:**
  - exactly N heats;
  - no overlap per PS (the tap slot occupies the PS);
  - a heat must finish inside the horizon;
  - mould readiness (cumulative heats tapped by slot t ≤ stock₀ + rate·t; a heat taps in its last slot);
  - floor buffer (ready moulds waiting ≤ buffer);
  - `g[t] ≥ base[t] + Σ profile[t − s]·y[s] − pv[t]`;
  - `base[t] + Σ profile[t − s]·y[s] ≤ CD·PF` (contract demand per slot, with the melt kW).
- **Objective:** Σ g[t]·rate[t]·Δt·(billed units per kWh) (+ a tiny tie-break preferring earlier starts).
- **Output:** start times, cost, the reference plan and its cost, the saving, heats moved out of the peak, peak-band furnace kWh, binding constraints, solver status, and the constraint violations of the raw configured plan.

**Reference ("Before") plan.** `reference_plan()` solves a second, tariff-blind MILP under the same constraints. Its objective is the L1 distance in minutes between its sorted starts and the plant's usual start hours (`Σ_t |starts by t − usual starts by t|`). For fewer heats than configured hours it keeps an even spread of those hours; for more, it adds usual extra hours. The saving is reported only when the reference is feasible; otherwise `saving_rs` is NaN (null in the API). `check_plan()` lists every violation of any plan; the raw configured hours (60 min apart for a 70-min cycle) are listed as `configured_violations`.

Without a profile (`profile_kw=None`, e.g. when `heat_slots`/`furnace_kw` are passed) every occupied slot draws the flat `furnace_kw`. `schedule_dp()` is a port of the Round-1 hourly DP for one PS; a test asserts that the MILP and DP agree on that flat hourly case, for both the TN and Round-1 tariffs. Each production call solves both MILPs in about 0.1–0.3 s.

Every API schedule response carries an immutable `plan_id` (a hash of day + inputs + starts), stored server-side so the bot can send and approve exactly the plan the user saw. Plans roll over Sundays to the next production day.

### 6.4 Measurement & verification (`mv.py`)
A whole-facility regression on twin data (IPMVP Option C-style), plus sub-meter engineering estimates per measure. Results are labelled "Estimated on twin", not "verified".

- **Data gate.** `coverage_gate(daily)` excludes a complete day when its incomer coverage is below 95%; or, on a production day, when no tonnage was matched, when detected heats explain less than 97% of furnace kWh (a meter gap dropped a heat), or when fewer than 90% of heats have a logged tonnage. The exclusions are listed with their reasons. With too few usable days the API returns `status: "insufficient_data"` and null values, never ₹0.
- `fit_baseline(daily, cfg)` uses OLS on usable baseline-period days: `kwh_day ~ a + b·liquid_t + c·is_production_day` (+ heats if it improves adjusted R² without collinearity).
- It reports R², CV(RMSE) and NMBE against project prototype daily criteria (CV(RMSE) ≤ 25%; NMBE within ±10%), labelled "Meets prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)". This is not a claim of compliance with an edition of ASHRAE Guideline 14.
- `verify_savings(model, daily_reporting)` gives the adjusted baseline vs actual, the avoided energy (kWh, %), and the estimated value of avoided electricity at each day's actual tariff rate.
- The fractional savings uncertainty at 90% uses the ASHRAE autocorrelated form `1.26·t·CV·sqrt[(n/n′)(1 + 2/n′)/m]`, with `n′ = n(1−ρ)/(1+ρ)`. The ±kWh band belongs on the kWh figure.
- Sub-meter rows compare complete baseline days with complete reporting days ("Sub-meter engineering estimate"); they are not production-normalised.
- The Overview SEC and peak-share tiles use usable production days on both sides, as a ratio of sums. Peak share is kWh in the tariff's peak bands.

The same functions run on the UCI real dataset (§6.7).

### 6.5 Carbon (`carbon.py`)
The output is an "Illustrative supplier emissions worksheet" (the Carbon Passport prototype), not a CBAM declaration.

- **Scope 2:** kWh × grid EF: 0.675 t/MWh, "CEA CO₂ Baseline Database v22.0, FY2025-26 (verify)". Config keeps a per-FY table (FY2024-25: 0.710, CEA v21). The Round-1 reproduction alone uses 0.72.
- **Scope 1:** LPG ladle preheat (+ diesel genset if present).
- **Allocation to heats:** furnace kWh is direct per matched heat. Auxiliary kWh and LPG days are allocated by tonnes **within each month**. Good-casting emissions use the yield. `coverage` reports matched vs detected heats, the furnace kWh that matched heats explain, and the unmatched furnace kWh (excluded). A heat flagged as a possible split or merge takes its share of auxiliary energy and LPG, then is left out of every product figure and listed in `coverage.excluded_heats`, because the meter and the pour log disagree on it.
- **Products per grade:** SG500-7 → "Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19"; FG260 → "Grey-iron pipe fitting, CN 7307 11". A worksheet filters heats to its grade (`product_key`, default `sg_fitting`).

On CBAM correctness:
- For iron and steel goods, CBAM counts **direct** embedded emissions plus **precursor** emissions. Only CBAM goods are precursors: pig iron here. FeSi/FeSiMg are not CBAM goods; they are reported as `other_upstream_t_co2_per_t`, in the total footprint but not in CBAM embedded. Indirect (electricity) emissions are reported for buyers' Scope 3 but are not priced under CBAM for iron and steel.
- The heading screen covers chapter 72 except 7204 (scrap) and the configured chapter-73 headings (7307 is covered). Pump-casing parts (CN 8413) are **not**. It is a screen, not a customs classification.
- Actual values need determination under the CBAM methodology and third-party verification. The worksheet makes no promise to replace default values. The charge mix is an assumption, not a logged charge sheet.
- The PDF is one deterministic A4 page with the new title, the product and grade, the other-upstream row, coverage and the grid EF source.

### 6.6 Renewables & fuel switch (`renewables.py`)
- **Rooftop solar sizing:** an hourly PV profile from monthly specific yield for the plant's city (config). It sweeps kWp from 0 up to the roof limit and computes self-consumption against the *actual* load profile, the ToD-weighted ₹ value, export at the feed-in rate, capex, simple payback, 25-year NPV and CO₂ avoided. It picks the max-NPV size; when that is the roof limit it is labelled "best tested size at the assumed roof limit". Each size also has a zero-export sensitivity (exports earn nothing).
- **Solar + scheduler synergy:** it re-runs the scheduler with the PV profile so melting tracks solar, and reports the extra saving, or "unavailable" when the comparison solve fails.
- **Green Energy Open Access** (screened at ≥ 100 kW, using contract kVA × PF as a kW proxy): solar OA supplies only the daytime hours (09:00–17:00, no banking or storage), so only that share of plant kWh (`coverage_share`, from the measured load) is replaced. Charges are itemised with sources; values without a source are "quote needed", as is the landed price. CO₂ counts only if the green attributes are retired for the plant.
- **Fuel switch:**
  1. LPG ladle preheat → electric ladle heater;
  2. a cupola → induction comparison for cupola plants (coke ratio, coke EF, blower kWh) **on the current grid and on solar/open-access power**. On a coal-heavy grid induction is *not* automatically lower-carbon than a cupola, and the planner must show that honestly. It reports both the break-even grid EF and the break-even coke ratio (the coke ratio at which a cupola emits as much as induction on today's grid).
- **Water:** cooling-tower make-up water saved by the interlock (evaporation ∝ heat rejected, from config), for the sustainability criterion.

### 6.7 Real data (`realdata.py`)
- **UCI "Steel Industry Energy Consumption"** (DAEWOO Steel, Korea, 2018, 15-min, CC BY 4.0, 35,040 rows). Download once to `data/public/` with a LICENSE/attribution note. Run M&V (baseline fit quality on real data), the PF detective, the anomaly detective, a ToD peak-share analysis and a demand-charge analysis. The output is a `ValidationReport` dict shown on the Evidence page as `measured`.
- **Indian load-survey importer:** parse a DISCOM HT meter load-survey CSV (timestamp, kWh/kVAh/kvarh per 15/30-min block) into the incomer columns, so a real Indian plant's data can be dropped in. The format is configurable by column mapping.

### 6.8 Annual model & uncertainty (`annual.py`, `uncertainty.py`)
`annual.py` ports `prototype/urjalens_sim.py` (evaluate, measures, scenarios) reading from `config.py`. It has two scenarios on the same representative-day model and hourly DP:

- **TN scenario** (`tn_results`, primary): the live TN HT tariff and the 0.675 t/MWh grid EF. Demand is billed on max(MD, 1,710 kVA); a PF penalty applies only below 0.90.
- **Round-1 scenario** (`round1_results`, legacy): always evaluated on `round1_config` (the Round-1 tariff and 0.72 t/MWh), and must reproduce the Round-1 numbers exactly (₹83.1 L, 15.4%; conservative ₹62.9 L; 539,238 kWh; 388 t CO₂). A test enforces this.

`scale_up` uses the Round-1 method: 1,000 plants × an average 2 GWh/yr cluster plant × the model's % kWh and % bill saving, with the assumption stated.

`uncertainty.py` runs a 5,000-draw Monte Carlo on the TN config over the key assumptions (distributions in config: furnace SEC after, leak share achieved, cooling kW, PF achieved, peak-band multiplier, the share of operational gains sustained). It gives P10/P50/P90 for ₹ and kWh savings and payback, labelled "5,000 of 5,000 assumed draws", plus a one-at-a-time tornado.

## 7. API (`api/`)

FastAPI, all under `/api`, JSON. On startup it loads or builds the demo DB, runs the engines once and caches the results. Requests are cheap.

**Demo clock.** The dataset's last day is shifted (by whole weeks, so weekdays stay aligned) to *today* in IST. "Now" is the current IST minute, and data after now is hidden, so the overview is live. A replay task appends the twin's reading for the current minute every 60 s, as if the gateway were posting.

| Endpoint | Returns |
|---|---|
| `GET /api/health` | status, data range, version |
| `GET /api/plant` | plant profile, channels, tariff, contract demand |
| `GET /api/overview` | KPI tiles (SEC last 7 production days vs baseline, estimated savings on twin over 30 days, peak-band kWh share, carbon intensity, PF), today's 15-min load vs ToD bands + the overlay of today's MILP plan, now marker, top 3 actions, machine health |
| `GET /api/timeseries?channels=&start=&end=&res=1min\|15min\|1h\|1d` | series |
| `GET /api/heats?start=&end=` and `GET /api/heats/{id}` | detected + matched heats; a single heat's 1-min trace with phases |
| `GET /api/actions` and `POST /api/actions/{id}` | one card per root cause (occurrences, first/last seen, group ids), open opportunity and risk totals kept apart; update the whole group's status (open/assigned/done/dismissed) and assignee |
| `GET /api/schedule/tomorrow` and `POST /api/schedule/optimise` | optimised vs feasible reference plan with `plan_id`, heat cycle and reference violations; re-solve with user params (heats, buffer, CD, solar on/off) |
| `GET /api/mv` | data gate and exclusions, baseline model stats, the adjusted-baseline vs actual daily series, cumulative estimate, uncertainty, prototype fit criteria, `status` |
| `GET /api/carbon/products` | the illustrative product per grade |
| `GET /api/carbon/passport?product=&period=` and `.../passport.pdf` | per-grade worksheet JSON / one-page PDF |
| `GET /api/renewables` and `POST /api/renewables/plan` | solar sweep with zero-export case, recommended size, daytime solar OA with itemised charges, fuel switch, water |
| `GET /api/impact` | TN (primary) and Round-1 (legacy) scenarios, the savings ladder, Monte Carlo on TN, tornado, 1,000-plant scale-up (Round-1 method) |
| `GET /api/validation` | UCI real-data results, heat-detection and detective scores vs twin ground truth |
| `POST /api/ingest` (header `X-Api-Key`) | gateway batch `{gateway_id, readings:[{ts, channel: kW, …}]}` → store |
| `GET/POST /api/whatsapp/webhook` | Meta verification + inbound messages; fails closed (503) without an app secret, verifies the signature, de-duplicates provider message IDs |
| `POST /api/whatsapp/simulate` | `{phone, text \| button_id, lang}` → bot replies (same code path as the webhook) |
| `GET /api/whatsapp/messages?phone=` and `POST /api/demo/reset` | this session's transcript; reset this session only |

Every numeric block carries `"provenance": "simulated" | "measured" | "modelled" | "assumption"`. Ingest from the simulator is labelled `simulated` (setting `INGEST_PROVENANCE`).

**Demo sessions.** Each browser sends `X-Demo-Session: demo-<12 hex>` (stored in localStorage; the simulator phone is the same id). Action states, bot memory and messages are stored under `"{session}|…"` keys, so one judge's "Done" or "Approve" never changes another's view. Real WhatsApp users share the server-side `whatsapp` session, which a browser cannot select.

**Plans.** Schedule responses are stored by `plan_id`; the bot's `tomorrow_plan(plan_id)` returns exactly that plan, or `unknown_plan` for an unknown id or a past day.

## 8. WhatsApp bot

The bot is a finite-state conversational bot (no LLM) whose messages come from templates in 5 languages: English, தமிழ், हिन्दी, ಕನ್ನಡ, తెలుగు.

Flows:
1. A 07:30 daily brief: yesterday's kWh/t vs target, ₹ wasted and the top 3 actions with 1-tap buttons (Done / Assign / Snooze).
2. The heat log: the supervisor sends `H 7 SG 1.45` or taps a quick-reply, and it is logged against the detected heat.
3. A real-time alert, e.g. "Compressor running, no production, ₹X/hour" with buttons.
4. Tomorrow's heat plan at 20:00 with an Approve button.
5. `help` and a language switch.

Translations must be short and plain, and are reviewed by a native speaker before the demo video (tracked in `docs/TRANSLATIONS.md`).

## 9. Frontend (`web/`)

The visual language follows the Round-1 wireframe (`wireframes/dashboard.png`): dark green top bar `#0b3d2e`, accent `#3dcd58`, ink `#0b0b0b` / `#52514e`, muted `#898781`, line `#e1e0d9`, surface `#fcfcfb`, warning `#fab219`, critical `#d03b3b`, solar band `#fdf1c2`, peak band `#fbe1e1`. The font stack is "Segoe UI", "Nirmala UI", system-ui. It uses calm white cards with 1 px borders, no gradients and no emoji, and numbers in tabular figures.

Pages, which are routes in the top nav:
1. **Overview:** the wireframe made real.
2. **Heats:** a timeline and a table, SEC by grade/shift, and a single-heat drill-down.
3. **Actions:** the inbox with status changes.
4. **Scheduler:** a baseline vs optimised Gantt, constraint controls, re-solve live, and "Send to supervisor".
5. **Savings (M&V):** baseline vs actual, cumulative savings with an uncertainty band, and ASHRAE checks.
6. **Carbon:** the passport, the CBAM actual vs default explanation, and PDF download.
7. **Decarbonise:** the solar sweep chart, recommended kWp, solar-aware schedule, open access, fuel switch and water.
8. **Impact:** P10/P50/P90, tornado, scenarios, and the 1,000-plant scale-up.
9. **Evidence:** real-data validation, detection accuracy, methodology, assumptions with provenance, and "run it yourself".

There is a persistent WhatsApp phone panel (toggle) that uses `/api/whatsapp/simulate`. Layout is responsive: Overview and WhatsApp must work at 390 px wide for the owner on a phone.

## 10. Quality bar

- Engine: pytest unit tests per engine, the Round-1 reproduction test, the MILP = DP test, and detection accuracy tests against twin ground truth. `pytest -q` runs in < 60 s.
- API: TestClient tests for every endpoint (shape + provenance).
- Web: `npm run build` and `tsc --noEmit` are clean, with no console errors. Every page is checked visually at 1440 px and 390 px.
- No secrets in the repo; `.env.example` documents `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_VERIFY_TOKEN`, `INGEST_API_KEY`.
