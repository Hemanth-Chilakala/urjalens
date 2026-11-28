# Evidence pack

These are the real outputs of the UrjaLens prototype, captured from a production build on 28 Nov 2026 at about 20:05 IST. `docs/VALIDATION.md`, the Prototype-Round write-up and the deck were generated from these files, so every number in them can be traced to a file here.

The demo plant is fictional and all foundry data is simulated by a digital twin. "Now" in these files is Saturday 28 Nov 2026, 20:05 IST. The plant does not melt on Sundays, so the next production day is Monday 30 Nov.

| Path | What it is |
|---|---|
| `screenshots/<page>-1440.png`, `<page>-390.png` | Full-page captures of the 9 dashboard pages at desktop (1440 px) and phone (390 px) width, with live API data. `report.json` lists load time, overflow and console errors per page (all zero). |
| `screenshots/whatsapp-390.png` | The in-app WhatsApp simulator on a phone. |
| `api/*.json` | What each endpoint returned: overview, heats, a single-heat trace, actions (24 h and 30 days), the next production day's schedule, a re-solve with 10 heats and 200 kWp, M&V, the emissions worksheet for three periods, renewables, impact, validation, plant and health. |
| `pdf/passport_*.pdf` and `.png` | The one-page emissions worksheet PDF for the last 30 days and for the baseline period, with page-1 renders. |
| `bot_transcripts.md` | Conversations with the WhatsApp bot in English, Tamil, Hindi, Kannada and Telugu through `POST /api/whatsapp/simulate`, which runs the same code as the Meta webhook. |
| `gateway_ingest_log.txt` | The gateway simulator posting four minutes to `/api/ingest` with an API key (all accepted). A request without the key returned 401. |

To reproduce: build and run the Docker image (see the main README), then compare. The twin is deterministic, so on the same date the numbers match; on another date the 120-day window moves and the figures shift slightly.
