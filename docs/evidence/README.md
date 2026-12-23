# Reference evidence at the frozen demo clock

[December release](../release/) · [Meter data and sources](../INDEPENDENT_EVIDENCE.md) · [Paired simulations](../WORKBENCH.md)

These are real outputs of the UrjaLens prototype, captured on the dev VM on 23 Dec 2026 with the demo clock frozen at **Saturday 28 Nov 2026, 20:05 IST** (`DEMO_AT=2026-11-28T20:05:00+05:30`, `PUBLIC_DEMO=1`). The API files, worksheet PDFs, bot transcripts and public-demo guards are from data revision `r67381f0d9ade5cd`, the LF-normalised revision reported identically on Windows CRLF checkouts, clean Linux Git archives and the Docker image.

**Older than that revision:** `gateway_ingest_log.txt` was not captured again. The files in `screenshots/` are from the November revision `rc5ebbfe8bff09a4` until the final set replaces them; where a screenshot and an API file differ, use the API file.

The demo plant is fictional and all foundry data is simulated by a digital twin. The plant does not melt on Sundays, so the next production day is Monday 30 Nov. This snapshot includes a measured Korean steel-plant dataset. The December release adds two measured equipment streams.

| Path | What it is |
|---|---|
| `api/*.json` | What each endpoint returned, read with one server-issued demo session (`api/session.json`): health, plant, overview (with the lead heat), heats, the lead heat `20261128-02` and one normal heat, actions (24 h and 30 days), the next production day's plan, its sensitivity table, a custom solve with 10 heats and 200 kWp, M&V, the emissions worksheet for both products and three periods, renewables, impact and validation. |
| `api/pdf_headers.json` | For each worksheet PDF: the passport id, period and revision from the PDF's response headers next to the JSON's. They match, so the page and its PDF show the same numbers. |
| `pdf/passport_*.pdf` and `.png` | The one-page emissions worksheet PDFs (SG500-7 and FG260 for the last 30 full days, SG500-7 baseline), fetched through the page's own share links, with page-1 renders. |
| `bot_transcripts.md` | WhatsApp bot conversations in English, Tamil, Hindi, Kannada and Telugu through `POST /api/whatsapp/simulate`, which runs the same `bot.handle` code as the Meta webhook. English and Tamil cover opt-in, the brief, assigning the top card (the 15-minute demand risk) to Production, a custom plan handed from the Scheduler and approved, live status, a heat-log preview, a rejected weight, the bill, and STOP/START. The last two sections (`en_default`, `ta_default`) hand the default next-day plan (`7117920a163cb4ee`) to the phone and approve it. All were captured from one test server on the dev VM. The brief uses the same baseline as the Overview (1,469 kWh/t). |
| `screenshots/<page>-1440.png`, `<page>-390.png`, `<page>-390-top.png` | Full-page captures of the nine dashboard pages at desktop (1440 px) and phone (390 px) width, plus the first phone screen. |
| `screenshots/whatsapp-*.png`, `scheduler-custom10-*.png`, `two-sessions-*.png` | The in-app simulator; the custom 10-heat solve, the phone receiving exactly its starts, and the Scheduler showing the phone approval; two browser sessions that do not see each other's changes. |
| `screenshots/report.json` | Per page: load time, horizontal overflow, console and HTTP errors (all zero), plus the results of the two-session, custom-plan and expired-token checks. |
| `gateway_ingest_log.txt` | The gateway simulator posting five minutes to `/api/ingest` on a separate non-public server with an API key (all accepted); without the key the server returned 401, and the public demo returned 403. |
| `public_demo_guards.txt` | Ingest and the WhatsApp webhook return 403 on the public demo. |

To reproduce: build the Docker image with `--build-arg DEMO_AT=2026-11-28T20:05:00+05:30`, run it with `PUBLIC_DEMO=1`, and compare. The twin is deterministic and the clock is frozen, so the numbers match.
