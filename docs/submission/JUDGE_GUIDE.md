# Evaluate UrjaLens: one minute, or five

**[Watch the 4:17 film](https://urjalens-516836776248.asia-south1.run.app/demo.html)** or [open Factory Lab](https://urjalens-516836776248.asia-south1.run.app/lab). In Factory Lab select **Replay a mould delay**, then **Yes, will delay** and **Whole day**. Compare the same delay with and without a later start. On the Evidence page, change the simulated delay from 60 to 90 minutes. Half of those longer cases fail the checks. The [walkthrough](../WORKBENCH.md) documents the limits and reproduction steps.

## Reference plant

**Open the live demo:** https://urjalens-516836776248.asia-south1.run.app · no login · Google Cloud Run (the first load after a quiet period can take a few seconds while the container starts).
**Offline fallback** · [Download the standalone HTML and screenshots](../release/). The [reference evidence](../evidence/) includes API responses, PDFs and five languages of simulator transcripts.

The reference plant is a **digital twin** of a fictional Coimbatore foundry (Sri Murugan Castings: grey and SG iron, one 1.5 t crucible on a 1,200 kW medium-frequency supply, two shifts 06:00–22:00, TNERC HT Tariff I). The header says "Demo plant · simulated data", and every number carries a provenance tag: **Measured** (real meter data), **Simulated** (twin), **Modelled** (annual model or optimiser), **Assumption** (configuration).

**The clock is frozen at Saturday 28 Nov 2026, 20:05 IST** (`DEMO_AT=2026-11-28T20:05:00+05:30`). Factory Lab uses a separate clock. Reference pages and simulator replies use the frozen time, so the app shows the same numbers as the write-up, the deck and [`docs/VALIDATION.md`](https://github.com/Hemanth-Chilakala/urjalens/blob/main/docs/VALIDATION.md) whenever you open it.

**Sessions.** Each browser tab gets its own server-issued demo session. Your Assign, Approve or Send-to-phone clicks are visible only in your tab; another judge's clicks never change your view.

**Heat log on the public demo.** If you type a heat log in the simulator (for example `H 7 SG 1450`), the bot shows the receipt as a **preview** that only your session's bot sees. It is not written to the shared plant log, so the Heats page and other visitors see no change.

---

## The one-minute path

| Step | Click | What you should see |
|---|---|---|
| 1 | **Overview** (opens first) | The lead finding: **Heat 20261128-02 held 36 min (practice 7)**: 948 kWh, 660 kWh/t vs FG260 target 600, ₹748 on this heat, about ₹8,031/month if it recurs, owner Production. Beside it, site energy per tonne **1,396 kWh/t (was 1,542)**. |
| 2 | **WhatsApp** (top right) → set **Conversation language** to தமிழ் → quick button **Daily brief** → on alert 3 (hold 36 min) tap **ஒப்படை** (Assign) → **உற்பத்தி** (Production) | The receipt "வேலை ஒப்படைக்கப்பட்டது: உற்பத்தி. நன்றி." ("Assigned to Production. Thank you."). The simulator runs the same bot code as the Meta webhook; nothing goes to a real phone. |
| 3 | **Savings** | **34,913 kWh** avoided over **26 usable days**, **9.1%** of the production-adjusted baseline, 90% range 29,987–39,839 kWh; ₹2,89,476 over the 26 days (30-day equivalent ₹3,34,011). "Estimated on twin", not a plant measurement. |

## The five-minute tour

| Minute | Page and click | Look for | What it shows |
|---|---|---|---|
| 0:00 | **Overview** | Lead heat card; five tiles with their windows; today's load under the TN ToD bands; the action inbox with the 1,824 kVA demand spike marked **Risk** | The plant at a glance. A demand spike is a risk if repeated (₹69,611/month), priced above the 1,710 kVA billing floor, never added to the savings. |
| 0:40 | **Heats** → **"Inspect the longest hold today: H2 · 36 min at 07:15"** | The one-minute furnace trace: melt, a 36-minute hold, tap | Heats are detected from furnace power (precision 99.4%, recall 99.8% against twin ground truth). |
| 1:15 | **WhatsApp** → Daily brief → alert 3 → **Assign → Production**. Try `H 7 SG 1450`, then the typo `H 7 SG 14.5` | Noted/Assign only on the risk; the heat log preview; the typo rejected with the format shown again | Supervisor's view in five languages (machine-drafted; native review pending). |
| 2:00 | **Scheduler** | "Next production day · Mon 30 Nov" (Sunday is closed); **"580 kWh of melting leaves the peak = 580 × ₹7.50 × 25% = ₹1,088/day"**; reference vs plan Gantt; the sensitivity table. Move **Heats** to 10 (a custom solve: ₹3,561/day against its own reference, mould supply matched to 10 heats) and click **Send to supervisor (simulator)**; tap **Approve** on the phone | A MILP on 5-minute slots with a 75-minute cycle (p75 71 min rounded up), mould readiness, floor buffer and contract demand. The saving counts only against a feasible tariff-blind plan. The phone receives exactly the starts you saw, and the approval shows on the Scheduler. |
| 3:00 | **Savings** | The cumulative curve with its kWh band; 26 usable days; 8 days excluded by meter or heat-data checks (3 in reporting); holdout 2.93%; the Pro and Zero tables | Production-adjusted whole-facility regression on the twin, one money basis: measured ₹2,89,476 over 26 days, 30-day equivalent ₹3,34,011, conservative ₹2,89,476 per month. |
| 3:30 | **Evidence** | **"Fit missed: CV(RMSE) 37.9% vs 25% threshold"** on real Korean steel-plant data; holdout 27.95% | The method on real data, and where it fails without a production driver. |
| 4:00 | **Carbon** → **Download PDF** | SG500-7 (CN 7307 19 10): CBAM embedded **1.017**, total 2.172 t CO₂/t good; **EU default for India 3.859** (4.245 with the 2026 mark-up); the amber "simulated, unverified" banner | An illustrative supplier emissions worksheet per grade, not a CBAM declaration. |
| 4:30 | **Impact** | TN annual model **₹44.7 lakh/yr (7.9%)**; payback **8.7 months all-in** on ₹32.0 lakh and **4.1 months** on the Full kit + savings bundle (₹15.0 lakh); capex at Schneider India MRP; the savings ladder | Each ladder rung answers a different question and they are not added. The legacy Round-1 ₹83.1 lakh used an illustrative kVAh tariff. |

Optional: **Decarbonise** (350 kWp rooftop at the roof limit; open-access break-even generator tariff ₹4.69/kWh; electric ladle preheat on grid power adds CO₂, and the page says so) and **Actions** (one card per root cause; ₹25,828/month from 4 opportunity root causes, risk and information counted apart).

---

## Reproduce locally

Prerequisite: Docker. From the repository root (https://github.com/Hemanth-Chilakala/urjalens, branch `main`):

```bash
docker build --build-arg DEMO_AT=2026-11-28T20:05:00+05:30 -t urjalens .
docker run --rm -p 7860:7860 -e PUBLIC_DEMO=1 urjalens      # open http://localhost:7860
```

- With `DEMO_AT` set at build time the demo snapshot and engine cache are baked into the image, so the container starts quickly and shows the evidence numbers. `DEMO_AT` is also in the image's environment; pass `-e DEMO_AT=...` to change it.
- `PUBLIC_DEMO=1` matches the hosted demo: ingest and the WhatsApp webhook return 403 and simulator heat logs are previews.
- API documentation: `http://localhost:7860/api/docs` (OpenAPI).
- Tests (Python 3.12): `pip install -e engine -e "api[dev]"`, then `python -m pytest -q engine/tests` and `cd api && python -m pytest -q`. The recorded internal run: 1,372 of 1,372 passed (VALIDATION §12).
- Regenerate the validation report from a running API: `python scripts/validation_report.py`.
- The legacy Round-1 annual figure (₹83.1 lakh on an illustrative tariff) is reproduced by `engine/urjalens/annual.py`; a test enforces it.

---

## Evidence index

| Claim | Value | Evidence |
|---|---|---|
| Lead heat | 20261128-02: 36 min vs 7, 948 kWh, 660 vs 600 kWh/t, ₹748 on the heat, about ₹8,031/month for the cause | VALIDATION §3; `docs/evidence/api/heat_detail_lead.json`, `overview.json` |
| Savings on the twin | 34,913 kWh over 26 usable days, 9.1%, range 29,987–39,839 kWh; ₹2,89,476; 30-day equivalent ₹3,34,011 | VALIDATION §4; `api/mv.json` |
| Specific energy | 1,542 → 1,396 kWh/t good, −9.5% (last 7 production days) | VALIDATION headline; `api/overview.json` |
| Scheduler | ₹1,088/day = 580 kWh × ₹7.50 × 25%; sensitivity table | VALIDATION §5; `api/schedule_tomorrow.json`, `schedule_sensitivity.json` |
| TN annual model | ₹44.7 lakh/yr (7.9%), 5,17,638 kWh, 349 t CO₂; 8.7 and 4.1 months | VALIDATION §6; `api/impact.json` |
| Heat detection, detectives | P 99.4%, R 99.8%; 15 of 15 injected events | VALIDATION §2–3; `api/validation.json` |
| Real-data fit | training CV(RMSE) 37.9%, holdout 27.95%: missed | VALIDATION §1 |
| Emissions worksheet | CBAM embedded 1.017, total 2.172; EU default 3.859 | VALIDATION §10; `api/carbon_passport_last_30d.json`; `pdf/passport_last_30d.pdf` |
| Screens and checks | 13 views at desktop and phone widths | [December screenshots](../release/UrjaLens_Screenshots.zip) and [checks](../workbench_browser_checks.json) |
| Bot | Five languages: brief, assign, plan, approve, heat-log preview, bill, STOP/START | `docs/evidence/bot_transcripts.md` |
| Public-demo guards | ingest and webhook 403 | `docs/evidence/public_demo_guards.txt`, `gateway_ingest_log.txt` |

## What the prototype does not prove

No Indian plant has run UrjaLens, and there is no customer, pilot, letter of intent or lender. Output and quality are assumed (65% yield). The twin is less noisy than a real plant. The separate stress study reports synthetic false alarms. Rates on real shifts remain unknown. The tariff rates must be confirmed on the plant's own bill. Non-Schneider capex has no quote. WhatsApp templates are drafted, not registered, and the non-English copy awaits native-speaker review.
