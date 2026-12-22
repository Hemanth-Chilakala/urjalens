# UrjaLens

**An energy copilot for Indian SME induction foundries.** UrjaLens detects heats from furnace power, matches it to a one-message WhatsApp heat log, prices each loss on the Tamil Nadu tariff with a named owner, plans the next production day's heats, estimates savings against a production-adjusted baseline, and prints a per-grade emissions worksheet with the CBAM boundary.

> **Try the [Factory Lab walkthrough](docs/WORKBENCH.md).** Open Factory Lab, select **Replay a mould delay**, accept **Yes, will delay** and choose **Whole day**. Both simulated shifts pour 12 heats. The later start uses 90.2 kWh less. [Run the experiment](https://urjalens-516836776248.asia-south1.run.app/lab) or [inspect the measured data](https://urjalens-516836776248.asia-south1.run.app/evidence).

The foundry is fictional. Sri Murugan Castings has a 1.5 t crucible, a 1,200 kW supply and two shifts. No Indian plant has run UrjaLens, and there is no customer, signed pilot or lender. [Public industrial readings](docs/INDEPENDENT_EVIDENCE.md) test import, aggregation and regression fit. All intervention outcomes are simulated.

Built for the Schneider Electric *Yuva Yodha Energy Tech Hackathon 2026*, Challenge 04: Smart Manufacturing (Industrial Energy & Process Efficiency). Solo entry by Hemanth Chilakala (team "The Singleton").

| | |
|---|---|
| ▶ Demo video (4:17) | [Watch with English captions](https://urjalens-516836776248.asia-south1.run.app/demo.html) |
| Live demo (no login; clock frozen at 28 Nov 2026 20:05 IST) | https://urjalens-516836776248.asia-south1.run.app |
| Supporting documents (judge guide, BOM, tariff sheet, X-Ray sample, pilot plan) | [`docs/submission/`](docs/submission/) |
| Evidence pack (static fallback) | [`docs/evidence/`](docs/evidence/) |
| Reference results | [`docs/VALIDATION.md`](docs/VALIDATION.md) |

[Prototype slides, architecture, write-up, screenshots and offline demo](docs/release/) · [December walkthrough and test results](docs/WORKBENCH.md)

![Overview page at the frozen demo clock (simulated data)](docs/evidence/screenshots/overview-1440.png)

## Headline numbers

The November reference results come from [`docs/VALIDATION.md`](docs/VALIDATION.md), generated from the running API at the frozen demo clock 28 Nov 2026 20:05 IST (data revision `rc5ebbfe8bff09a4`, commit `5ef62a7`).

| Result | Value | Provenance |
|---|---|---|
| Lead heat | Heat 20261128-02 held 36 min against a 7-min practice: 948 kWh, 660 kWh/t vs the FG260 target of 600; ₹748 of holding excess on that heat, about ₹8,031/month for the cause if it recurs | simulated |
| Site energy per tonne of good castings | 1,542 → 1,396 kWh/t (−9.5%), last 7 production days vs baseline-phase production days | simulated |
| Savings estimated on the twin | 34,913 kWh over 26 usable days, 9.1% of the production-adjusted baseline; 90% regression-only range 29,987–39,839 kWh | simulated |
| Value of that electricity | ₹2,89,476 over the 26 usable days; 30-day equivalent ₹3,34,011; ₹40.6 lakh/yr annualised (conservative: excluded days earn nothing, −13%) | simulated |
| Next-day heat plan | ₹1,088/day = 580 kWh moved out of the peak × ₹7.50 × 25%, against a feasible tariff-blind reference; no heat start moves out of the peak | modelled |
| Annual model on TNERC HT Tariff I (T.O. 6 of 2025) | ₹44.7 lakh/yr (7.9% of the bill), 5,17,638 kWh, 349 t CO₂; payback 8.7 months all-in on ₹32 lakh, 4.1 months on the Full kit + savings bundle (₹15 lakh) | modelled |
| Emissions worksheet, SG500-7 (CN 7307 19 10) | CBAM embedded 1.017 t CO₂e/t good against the EU default for India 3.859 (4.245 with the 2026 mark-up); total 2.172 | simulated |
| Real meter data (UCI, Korea) | Daily savings fit missed the prototype fit criteria without production data: training CV(RMSE) 37.9%, holdout 27.95% vs 25% | measured |

On a Tamil Nadu HT bill, power-factor tuning saves nothing while PF stays at or above 0.90, demand cuts below the 90% billing floor save nothing, and both ToD peaks fall inside a two-shift day. The saving comes from switching off idle loads, fixing air leaks, interlocking cooling pumps and shortening furnace holding. There are no AI or machine-learning models in the savings path: the analytics are signal processing, a mixed-integer optimiser (SciPy HiGHS) and least-squares regression.

## Run it with Docker

One container serves the API and the dashboard. To see exactly the evidence numbers, pin the demo clock at build time (this also bakes the demo snapshot into the image, so it starts fast):

```bash
docker build --build-arg DEMO_AT=2026-11-28T20:05:00+05:30 -t urjalens .
docker run --rm -p 7860:7860 -e PUBLIC_DEMO=1 urjalens      # open http://localhost:7860
```

- `DEMO_AT` freezes the reference plant. Factory Lab has its own simulation clock. Without this setting the image still runs and builds the twin on start.
- `PUBLIC_DEMO=1` is the hosted setting: ingest and the WhatsApp webhook return 403, and simulator heat logs are previews seen only by that browser session.
- Each browser tab gets its own server-issued session token (`X-UrjaLens-Session`); see `.env.example` for `SESSION_SECRET` and the other settings.
- Cloud Run sets `PORT`; elsewhere the container listens on 7860. API docs: `/api/docs`.

For development (Python 3.12, Node 22):

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -e engine -e "api[dev]"
python -m pytest -q engine/tests && (cd api && python -m pytest -q)
DEMO_AT=2026-11-28T20:05:00+05:30 uvicorn urjalens_api.main:app --app-dir api --port 7860
(cd web && npm ci && npm run dev)                       # http://localhost:5173
```

`python scripts/test_report.py` runs the engine, API including bot, gateway and web suites. [The December test report](docs/test_report.json) records 1,572 passing tests. The [independent stress study](docs/STRESS_V2.md) met 27 of 28 performance targets.

## Where things are

| Part | Where | What it is |
|---|---|---|
| Engines | `engine/urjalens/` | Digital twin, heat detection, eight waste detectives, MILP heat scheduler, production-adjusted M&V (IPMVP Option C-style, prototype fit criteria CV(RMSE) ≤ 25% and NMBE within ±10%), emissions worksheet with the CBAM boundary, TN annual model, solar and open-access screening, UCI real-data checks |
| API and bot | `api/` | FastAPI with the frozen demo clock, signed sessions, gateway ingest, WhatsApp webhook and simulator; the bot in English, Tamil, Hindi, Kannada and Telugu (machine-drafted; native review pending) |
| Dashboard | `web/` | React + TypeScript, 13 views, checked at 390 px |
| Gateway | `gateway/` | Edge-gateway simulator that posts one-minute readings to `/api/ingest` |
| Evidence | `docs/evidence/` | API JSON, worksheet PDFs, screenshots at both widths, bot transcripts, gateway log, public-demo guards, all at the frozen clock ([README](docs/evidence/README.md)) |
| Docs | `docs/` | [VALIDATION](docs/VALIDATION.md), [DESIGN](docs/DESIGN.md), [API](docs/API.md), [WhatsApp templates](docs/WHATSAPP_TEMPLATES.md) (drafts, not registered), [translations review sheet](docs/TRANSLATIONS.md) |
| Public data | `data/public/` | UCI Steel Industry Energy Consumption dataset (CC BY 4.0) |

The legacy Round-1 simulation (`prototype/urjalens_sim.py`, an illustrative kVAh tariff) is kept only for reproducibility; `engine/urjalens/annual.py` reproduces its ₹83.1 lakh figure and a test enforces it.

## What this prototype does not prove

No Indian plant has run UrjaLens. Output and quality are modelled. The reference twin assumes 65% good casting yield. [Synthetic stress tests](docs/STRESS_V2.md) expose missed peak events and data gaps. False alarms per real shift remain unknown. Confirm rates on the site's own bill and obtain quotes for installed costs. WhatsApp templates are drafts. See [the reference limitations](docs/VALIDATION.md) §13.

## Author and license

Hemanth Chilakala, B.Tech Electronics & Computer Engineering, Amrita Vishwa Vidyapeetham, Bengaluru. Released under the [MIT License](LICENSE).

Third-party data retain their own licences. See the [public data credits and transformations](docs/INDEPENDENT_EVIDENCE.md). Development of the new experiments used AI coding assistance.
