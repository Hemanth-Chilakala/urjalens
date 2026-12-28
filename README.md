# UrjaLens

**The moulds are late. Start the next melt, or wait?** In a small induction foundry nobody can tell, so molten iron sits in the furnace and burns power while it waits. UrjaLens warns the shift supervisor before the melt starts, on their own phone, in Tamil. The supervisor checks the furnace and decides. UrjaLens only counts a saving if the foundry still pours the same metal.

One late mould is small. The rest of the plant is not: cooling pumps, idle machines and air leaks carry most of the money. In our simulated plant the middle estimate is **₹29.8 lakh a year** (5.5% of the bill) and **235 t CO₂** less, and the full ₹32 lakh comes back in **13.2 months**.

| | |
|---|---|
| **Try it** (no login) | [Run the shift in Factory Lab](https://hemanth-chilakala.github.io/urjalens/lab): press **Replay a mould delay**, and scan the code to get the warning on your phone |
| **Film** | [Watch, 3 min 53 s, English captions](https://hemanth-chilakala.github.io/urjalens/demo.html). Its line on where the meters sit describes the Full kit |
| **Deck and write-up** | [Prototype deck](docs/release/UrjaLens_Prototype_Deck.pdf) · [Write-up](docs/release/UrjaLens_Prototype_Writeup.pdf) · [Architecture](docs/release/UrjaLens_Architecture.pdf) |
| **Five-minute tour** | [Judge guide](docs/submission/JUDGE_GUIDE.md) |

**How a foundry starts**

1. **₹25,000 study of its own meter file.** No hardware. We read the plant's 15-minute HT meter file (the load survey) with its bills and heat log, and say where the money goes. The plant can stop after the study. [What the study adds](docs/submission/ENERGY_XRAY_SAMPLE.md) to the free browser tool.
2. **Starter kit**, three Schneider devices, about ₹3 lakh installed, and ₹6,000 a month. It is a first setup, not a promise of the yearly saving.
3. **Repairs only where the study finds waste.** Compliance work (₹17 lakh: a detuned capacitor panel ₹6 lakh and a harmonic filter ₹11 lakh) only if the bill or the measured harmonics call for it.

**What is simulated.** The foundry, Sri Murugan Castings, is made up, and so is every rupee above. No plant has run UrjaLens. There is no customer, pilot or signed letter. Real public data tests parts of the method, and two of those tests missed (below).

![The UrjaLens home page with the simulated plant](docs/evidence/screenshots/overview-1440.png)

## How it works

1. **The warning.** The moulding line stops. Before the next melt starts, UrjaLens tries 400 possible outcomes and, if waiting pays, sends one question: the moulds will be late, start heat 3 at 09:31 instead of 08:46, if the furnace is hot, fully tapped and cleared to idle. The supervisor replies yes, no or another number of minutes, in Tamil, English or Hindi, by button or in their own words. An unclear reply is asked again. With no reply the plan does not change. UrjaLens never sends a command to any machine.
2. **Where "moulds ready" comes from.** A meter cannot see moulds. In the lab the moulding report is simulated. In a pilot the moulding lead reports a stop with a repair estimate, then the restart and the sets ready against the heat queue, and the supervisor confirms the furnace state. Missing, old or conflicting information means no timing advice.
3. **The rest of the plant.** Heats are found from the furnace power alone (99.8% of 1,211 simulated heats) and matched to a one-line WhatsApp heat log. Eight kinds of waste are checked; each finding names who should act and gives its price on the Tamil Nadu tariff. Separately, a planner sets tomorrow's heats from mould readiness, floor space, the demand limit and hourly prices.
4. **Honest savings.** Each detected heat needs an accepted weight. Gaps of up to five minutes in the meter record are interpolated; a day with a longer gap is left out, and UrjaLens says what is missing.
5. **Safety first.** The Advisor is built to answer a question that mentions a hazard with the site-procedure message only; it can still miss one.

No generative model writes an answer or calculates a saving. Savings come from signal processing, a mixed-integer planner (SciPy HiGHS) and least-squares regression. The Advisor page uses a small classifier and fixed rules to pick prepared answers ([how well it does](docs/ADVISOR_TEST.md)).

**Where the meters go.** A PowerTag Rope on the 50 Hz input of the furnace converter, only where that input is 480 V or less (its data sheet: 173 to 480 V between phases). Above 480 V the furnace needs a different meter, with its own price, chosen in the study. Harmonic compliance is judged at the point of common coupling on the HT side, not at the low-voltage incomer. The gateway has read an [emulated PM2230](docs/evidence/gateway/README.md), not a real meter. A production system can feed the [daily heat-log file](docs/HEAT_LOG_IMPORT.md); that is not tested with a live ERP.

The [architecture](docs/release/UrjaLens_Architecture.pdf) shows what runs today and what connects in a pilot. Detail: [DESIGN.md](docs/DESIGN.md), [hardware and installation](docs/submission/HARDWARE_BOM_AND_INSTALLATION.md).

## Results, with the misses

All from the simulated plant unless marked "real data". Every figure is traced in [NUMBERS_CHECK.md](docs/submission/NUMBERS_CHECK.md).

| Test | Result |
|---|---|
| The same shift, run twice | Same 12 heats, same last pour at 21:24. Waiting uses 27.9 kWh less and costs ₹913 less: ₹703 from melting outside the peak hours, ₹209 from the electricity itself. A good case, not a usual one |
| That morning, 120 times | Breakdown at 07:25, repair estimates from none to 90 minutes: a warning in 35 shifts. Taking the first one, all 35 cost less. 15 shifts ran late either way and got no credit |
| The breakdown at other hours | 540 more shifts, with a warning in 173. Taking the first one, 161 cost less. **12 cost more**, by at most ₹65, and got no credit. Median saving ₹147 |
| Energy per tonne of good castings, whole plant | 1,469 to 1,385 kWh (5.7% less), 12 production days against 33 before, at an assumed 65% yield. Both figures are above the 1,000 to 1,200 kWh that TERI (2015) gives for Coimbatore induction foundries, so an efficient plant should expect less |
| One simulated next day | The same 12 heats with 580 kWh less melting in the peak hours: ₹1,088 less than the same plan with the tariff ignored |
| Air leaks, **real data** (metro-train compressors) | Caught 4 of 4 leaks in the 2020 data the rule was built on, and **0 of 2** in 2022 data it had never seen. A leak alert only asks for an inspection ([study](docs/AIR_LEAK_STUDY.md)) |
| Savings method, **real data** (a Korean steel plant) | **Missed**: 27.95% error on unseen days against a limit of 25%. That data has no production record |
| Melting in peak hours, two tests on new simulated days | The first **failed**, so we changed the rule. The second, on fresh days, passed. The finding is now a question, and its rupees enter no total ([tests](docs/PEAK_HOLDOUT.md)) |

The yearly figures come from a model on TNERC Tariff Order No. 7 of 2026 (HT I: ₹7.50 a unit, ₹608 per kVA a month). In 8 of 10 modelled cases the saving falls between ₹27.8 and 31.7 lakh. If every fix is kept up all year it is ₹33.7 lakh; if only half of that arrives, the money takes 23.8 months to come back. Cooling is the largest line, and it assumes coil cooling stops 2 hours after the last heat. At 4 or 6 hours the every-fix total is ₹32.7 or 31.7 lakh, and the furnace maker's written limit decides. Without the cooling line the middle estimate is ₹19.7 lakh and 20.2 months. A cluster-typical plant at TERI's 1,200 kWh per good tonne would save about ₹18.2 lakh a year and take 21.9 months ([how](docs/CLUSTER_CASE.md)). Rooftop solar is a separate next step with its own cost, never added to these figures.

India has about 5,000 foundries, 90% of them MSMEs ([IIF](https://foundryinfo-india.org/profile_of_indian.aspx)). Coimbatore alone has about 535 ([TERI 2015](https://sameeeksha.org/pdf/clusterprofile/coimbatore-foundry-cluster.pdf)). We are looking for one foundry to try UrjaLens for 90 days, read-only first. The [pilot plan](docs/submission/PILOT_PLAN_AND_LOI_TEMPLATE.md) says who decides to go on, and by what test.

## Run it

One container serves the API and the dashboard. Pin the demo clock to see exactly the published figures:

```bash
docker build --build-arg DEMO_AT=2026-11-28T20:05:00+05:30 -t urjalens .
docker run --rm -p 7860:7860 -e PUBLIC_DEMO=1 urjalens      # open http://localhost:7860
```

- `DEMO_AT` freezes the reference plant and builds its data into the image. Factory Lab has its own simulation clock.
- `PUBLIC_DEMO=1` is how the public site runs: new meter data and the WhatsApp webhook are refused, and typed heat weights are previews seen only by that browser tab.
- Each tab gets its own signed session. `.env.example` lists the settings. API docs are at `/api/docs`.

For development (Python 3.12, Node 22):

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -e engine -e "api[dev]"
python -m pytest -q engine/tests && (cd api && python -m pytest -q)
DEMO_AT=2026-11-28T20:05:00+05:30 uvicorn urjalens_api.main:app --app-dir api --port 7860
(cd web && npm ci && npm run dev)                       # http://localhost:5173
```

`python scripts/test_report.py` runs the engine, API, gateway and web suites. [test_report.json](docs/test_report.json) holds the last recorded run. To repeat the lab experiments, see [WORKBENCH.md](docs/WORKBENCH.md#reproduction).

## Map of the documents

| Read this | For |
|---|---|
| [Judge guide](docs/submission/JUDGE_GUIDE.md) | Five minutes in the live app |
| [NUMBERS_CHECK.md](docs/submission/NUMBERS_CHECK.md) | Each figure, its kind and the file it comes from |
| [VALIDATION.md](docs/VALIDATION.md) | The reference results, generated from the running app, with the [saved API responses](docs/evidence/) |
| [WORKBENCH.md](docs/WORKBENCH.md) | The lab experiments, their limits and how to repeat them |
| [Pilot plan](docs/submission/PILOT_PLAN_AND_LOI_TEMPLATE.md) · [User test](docs/USER_TRIAL.md) | The 90-day pilot, its continue-or-stop test, and the five-minute test planned for its start |
| [Hardware](docs/submission/HARDWARE_BOM_AND_INSTALLATION.md) · [Tariff](docs/submission/TN_TARIFF_SHEET.md) · [Energy X-Ray](docs/submission/ENERGY_XRAY_SAMPLE.md) | Schneider devices at list price, the tariff paragraph by paragraph, the ₹25,000 study |
| [Real-data tests](docs/INDEPENDENT_EVIDENCE.md) · [Air leaks](docs/AIR_LEAK_STUDY.md) · [Peak melting](docs/PEAK_HOLDOUT.md) · [Stress test](docs/STRESS_V2.md) | The tests, including the ones that failed |
| [Advisor test](docs/ADVISOR_TEST.md) · [Translations](docs/TRANSLATIONS.md) | How often the Advisor is right; Tamil and Hindi wording still waiting for a native reader |
| [DESIGN.md](docs/DESIGN.md) · [API.md](docs/API.md) | How it is built |
| [All submission documents](docs/submission/) · [Release files and offline page](docs/release/) | Everything else |

| Code | What it is |
|---|---|
| `engine/` | Python: plant simulation, heat detection, waste checks, heat planner, savings method, emissions worksheet, yearly model |
| `api/` | FastAPI with the frozen demo clock, sessions, meter ingest, the phone relay and the WhatsApp simulator |
| `web/` | React and TypeScript: Factory Lab, the owner pages, Energy X-Ray, the Advisor |
| `gateway/` | A simulated edge gateway that posts one-minute readings |
| `data/public/` | Public datasets with their licences ([credits](docs/INDEPENDENT_EVIDENCE.md)) |

## Author and licence

Hemanth Chilakala, solo entry (team "The Singleton"), B.Tech Electronics and Computer Engineering, Amrita Vishwa Vidyapeetham, Bengaluru. Built for the Schneider Electric Yuva Yodha Energy Tech Hackathon 2026, Challenge 04: Smart Manufacturing. [MIT License](LICENSE). Third-party data keep their own licences.
