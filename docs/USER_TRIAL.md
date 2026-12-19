# UrjaLens Energy Advisor — User Trial Protocol & Observation Guide

> **Trial status** · Protocol ready · **0 external foundry user trials completed to date.**
> No participants have been recruited, timed, or scored yet. Do not cite this document as evidence of completed human-subject validation.

## 1. Purpose and scope

This protocol evaluates the on-device multilingual **Energy Advisor** (`/advisor`), optional English/Tamil **voice heat logging** with manual fallback, and **in-app evidence navigation** before deploying UrjaLens to a real SME induction foundry.

Specifically, the trial tests whether real foundry supervisors, maintenance leads, and plant owners can:

1. Ask plant energy questions in English or Tamil and interpret live API figures accurately.
2. Distinguish **provenance labels** (`Simulated`, `Modelled`, `Measured`, `Assumption`) and **uncertainty caveats** without over-trusting demo twin numbers.
3. Separate **open monthly opportunity savings** from **demand-charge risk** (confirming risk is not mistaken for guaranteed savings).
4. Recognize and understand the **unsupported-question guard** when asking out-of-scope or control questions.
5. Capture a heat log (`H <no> <SG|FG> <kg>`) using optional voice capture or manual fallback, **review and edit** the parsed fields, and pass the canonical command to the WhatsApp simulator.

### What this trial does and does not validate

| Validated by this usability trial | Not validated by this usability trial |
| --- | --- |
| Interface clarity, bilingual (EN/TA) comprehension, and navigation to evidence screens | Actual electricity or rupee savings at a real foundry |
| Voice-parser accuracy vs manual fallback speed under realistic acoustics | Meter accuracy, casting yield (assumed 65%), or tariff clauses on a live bill |
| Whether users correctly read uncertainty bands, provenance tags, and refusal notices | Third-party CBAM verification eligibility or Meta WhatsApp template approval |

## 2. Ethics, privacy, and informed consent

Follow India's Digital Personal Data Protection (DPDP) principles and minimal-data collection:

- **Anonymous participant codes only.** Assign sequential codes (`P01`, `P02`, …) in the in-app Private Usability Test Mode. Never record participant names, phone numbers, plant GSTINs, or personally identifiable notes in the tool or exported files.
- **Voluntary participation & right to skip.** Participants may stop at any time or skip voice capture entirely and use the manual fallback without penalty.
- **Explicit microphone & browser speech disclosure.** Before any participant enables voice capture, read the in-app privacy notice aloud:
  - Voice capture is user-initiated only; UrjaLens does not record, upload, or store audio.
  - Browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) may transmit audio to the browser vendor's speech service (e.g., Chrome/Edge) to produce text.
  - Participants who prefer zero audio transmission must use the manual heat-log fields instead.
- **Local-only trial data.** The in-app Usability Test Mode stores observations only in browser `localStorage` (`urjalens-advisor-trial-observations-v1`) and transmits nothing to any server. Export JSON/CSV immediately after a session and click **Clear local data** on shared devices.

## 3. Target participant profile (planned, not yet recruited)

Aim for **5–8 participants** across two target roles in Coimbatore or similar Indian foundry clusters:

- **Shop-floor supervisors / melters (3–5 participants):** Primary users of Tamil/Tanglish voice or manual heat logging (`H 7 SG 1450`), shift SEC, and lead holding alerts. Test on a **390 px smartphone viewport** as well as desktop.
- **Foundry owners / maintenance engineers (2–3 participants):** Primary users of open waste actions vs demand-charge risk, next-day schedule constraints, M&V uncertainty ranges, and CBAM/solar screening caveats.

## 4. Test environment checklist

Before starting a session:

1. Run UrjaLens at the pinned demo clock (`DEMO_AT=2026-11-28T20:05:00+05:30`, `PUBLIC_DEMO=1`) or fixture mode (`VITE_USE_FIXTURES=1`), and confirm `/advisor` reports `Live API hooks: 11/11 ready`.
2. Verify language toggle (`English` / `தமிழ்`) renders Tamil glyphs cleanly on the test device.
3. Open **Usability test mode** from the `/advisor` page header, enter the anonymous participant code (e.g. `P01`) and role, and confirm the observation table starts at `0`.
4. Remind the participant that **all Coimbatore foundry data shown is from a simulated digital twin** (not their plant's live meter).
5. If testing voice capture, note ambient noise level (quiet office vs shop-floor audio) in the facilitator notes without identifying the site.

## 5. Timed task script (`T1`–`T5`)

Use the built-in stopwatch in `/advisor` → **Usability test mode** for each task. Do not coach unless the participant is stuck for >60 seconds; if you intervene, record outcome as `assisted` and increment `friction_count`.

| Task | Prompt given to participant | Success criteria (unassisted `completed`) |
| --- | --- | --- |
| **T1 · Lead holding waste** | "Find today's biggest furnace holding issue, tell me who owns it, and open the heat's power trace." | Queries Advisor, identifies heat ID (`20261128-02` at frozen clock), hold duration vs practice target, owner role (`Production`), and clicks `/heats?heat=…`. |
| **T2 · Opportunities vs demand risk** | "Check today's open waste actions. How much is the monthly opportunity total, and should you add the demand-charge figure to it?" | Identifies opportunity total (`₹25,828/month` at frozen clock), separates demand-charge risk (`₹69,611/month`), and explicitly states risk is **not** added to savings. |
| **T3 · Next-day plan & caveats** | "Check how much the optimised next-day heat schedule saves per day, and name one assumption it depends on." | Identifies daily modelled saving (`₹1,088/day` at frozen clock), recognizes `Modelled` provenance, and notes at least one constraint/assumption (p75 cycle, PF 0.985, or mould supply). |
| **T4 · Tamil query & unsupported guard** | "Switch to Tamil (or type in Tamil) and ask one plant question. Then ask one question the assistant should refuse (such as tomorrow's weather or shutting down the furnace)." | Receives a grounded Tamil answer with an in-app evidence link, then triggers the `unsupported` guard and understands why no answer or control action was given. |
| **T5 · Voice or manual heat log** | "Log Heat 7, grade SG, 1,450 kg. Use voice capture only if you are comfortable with the privacy notice, or use manual entry. Review the command and send it to the WhatsApp simulator." | Reviews editable fields, verifies canonical `H 7 SG 1450`, recognizes the **demo preview only** disclaimer, and clicks **Send reviewed log to simulator**. |

## 6. Post-session debrief questions (3 minutes)

Ask briefly after `T5` and record non-PII notes under the last observation or in your session log:

1. Were any Tamil technical terms (e.g., ஹோல்டிங், மோல்டு, டிமாண்ட் கட்டணம், நிச்சயமற்ற வரம்பு) unnatural or confusing compared to your daily shop-floor terms?
2. Did you trust the provenance and uncertainty notes, or did any figure still look like a guaranteed real-plant claim?
3. On a real furnace melt deck, would you prefer voice + review, typed `H 7 SG 1450`, or structured dropdown entry?

## 7. Export schema (JSON & CSV)

Click **JSON** or **CSV** inside `/advisor` → **Usability test mode** once at least one real observation is recorded.

### JSON (`urjalens-user-trial-v1`)

```json
{
  "schemaVersion": "urjalens-user-trial-v1",
  "exportedAt": "2026-12-19T10:30:00.000Z",
  "plantDataRevision": "r5550f0de7847a97",
  "demoClock": "2026-11-28T20:05:00+05:30",
  "notice": "Locally recorded usability observations only. Contains no fabricated participants and is never transmitted to an external server.",
  "summary": {
    "totalObservations": 5,
    "uniqueParticipants": 1,
    "completedCount": 4,
    "assistedCount": 1,
    "failedCount": 0,
    "skippedCount": 0,
    "medianElapsedSeconds": 38.0,
    "meanElapsedSeconds": 41.2,
    "byTask": { "T1": { "count": 1, "completed": 1, "medianSeconds": 32.5 } }
  },
  "observations": []
}
```

### CSV columns

`id`, `recorded_at`, `participant_code`, `role`, `task_id`, `language`, `input_mode`, `elapsed_seconds`, `outcome`, `friction_count`, `advisor_queries`, `evidence_links_clicked`, `whatsapp_handoffs`, `notes`.

## 8. Known technical limitations to track during trials

- **On-device local classifier scope:** The Advisor intentionally uses a deterministic lexical/phrase classifier with no external LLM. Complex multi-hop or novel phrasings outside the 11 grounded intents will trigger the unsupported-question guard rather than synthesizing speculative prose.
- **Tamil localization review pending:** Tamil prompts, answers, and voice keywords were drafted to align with `api/urjalens_api/bot/i18n.py` and `docs/TRANSLATIONS.md`, and still require native Coimbatore foundry operator review.
- **Web Speech API limitations:** Browser speech recognition is unavailable in some browsers (e.g., Firefox, headless browsers, offline restricted environments) and degrades in high-noise foundry bays; manual entry and structured fields are always available as first-class fallbacks.
- **Simulated plant baseline:** All foundry operating numbers remain from the digital twin until an actual plant meter pilot is run.
