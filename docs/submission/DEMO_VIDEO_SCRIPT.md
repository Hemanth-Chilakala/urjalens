# UrjaLens demo video: what the film shows and where its numbers come from

**Watch:** https://drive.google.com/file/d/14dDXzQH_mxIluIP1Obe96Gk3rr7rG5CK/view?usp=sharing · length **3:35** (the form asks for 3–5 minutes) · 1080p H.264.

- **All data in the film is simulated.** The plant (Sri Murugan Castings, Coimbatore) is fictional; every foundry number comes from the digital twin, captured with the demo clock frozen at **28 Nov 2026 20:05 IST** (data revision `rc5ebbfe8bff09a4`, commit `5ef62a7`). The only measured data shown is the public UCI Korean steel-plant dataset (scene 8).
- **Voice:** a Microsoft neural text-to-speech voice (`en-US-AndrewNeural`, rate −6%). It is not a human recording.
- **Captions:** English captions are burned into the picture, and the same text ships as a separate `.srt` file (`UrjaLens_Demo.srt`). Captions use numerals; the voice reads numbers in words.
- **Source of the film:** the narration file `SE/video/script/narration.json` (one `say` line and one `show` caption per chunk) and screenshots and JSON from the frozen evidence pack. This page describes the finished film; it is not a script to record from.

## Scene list

Times are the caption times from `UrjaLens_Demo.srt`; the intro title (0:00–0:03) and the closing card (3:30–3:35) carry no narration.

| # | Time | What is on screen | Narration (`say`, as spoken) |
|---|---|---|---|
| 1 | 0:03–0:18 | Black, then the furnace power trace of heat 20261128-02 draws left to right; the hold band glows amber; counter "36 min"; badge "Simulated Coimbatore foundry"; the UrjaLens title. | "This is one batch of molten iron in a simulated foundry in Coimbatore. The furnace held it hot for thirty-six minutes, waiting for moulds. Nobody saw it. The owner only sees one electricity bill a month." |
| 2 | 0:19–0:34 | Overview dashboard (1440 px) with callouts on the site energy tile, the load chart with the two TN peak bands, and the action inbox. | "UrjaLens is an energy copilot for small induction foundries. It reads furnace and feeder power, detects heats from the furnace trace, prices the waste on the Tamil Nadu tariff, and gives the shift supervisor one clear action, on WhatsApp, in Tamil." |
| 3 | 0:35–0:52 | Heats page: "Inspect longest hold"; the heat 2 trace with the 36-minute hold highlighted; 948 kWh, 660 vs 600 kWh/t, ₹748 on this heat. | "Heat two used six hundred and sixty kilowatt-hours per tonne of liquid iron, against a practice target of six hundred. The extra holding energy on this one heat is worth about seven hundred and fifty rupees. Repeated holds like it add up to about eight thousand rupees a month." |
| 4 | 0:53–1:05 | Phone frame with the Tamil chat: the alert arrives, Assign, Production, the receipt. English gloss under each Tamil bubble. | "The supervisor gets the alert in Tamil, assigns it to Production, and the owner can see who has it. The power trace shows the hold. The supervisor checks the cause." |
| 5 | 1:05–1:29 | Scheduler for Monday 30 Nov: reference and UrjaLens Gantt rows with the TN peak bands shaded; the energy leaving the evening peak highlighted; ₹1,088/day and the arithmetic line. | "For Monday, the scheduler plans twelve heats around mould readiness and the contract demand. Both plans are feasible, with the same heats. UrjaLens moves five hundred and eighty kilowatt-hours of melting out of the peak, worth about one thousand and ninety rupees a day. It is a modest number, because both Tamil Nadu peaks fall inside a two-shift day, and we show it as it is." |
| 6 | 1:29–1:36 | "Send to supervisor"; the phone receives the same Monday plan (plan id 3e6c01e2eaf23165, 12 starts, ₹1,088/day) in Tamil; Approve; check mark. | "The supervisor receives exactly that plan on the phone, and approves it." |
| 7 | 1:37–1:58 | Savings page: the cumulative avoided-kWh curve and its band; tiles 34,913 kWh, 9.1%, 26 usable days, range 29,987–39,839 kWh. | "Did it work? On the digital twin, over twenty-six usable days, the plant used about thirty-five thousand kilowatt-hours less than its production-adjusted baseline. That is nine point one percent, with a regression range of thirty thousand to forty thousand kilowatt-hours. The yield is assumed; a pilot must measure good castings and quality." |
| 8 | 1:59–2:12 | Evidence page: "Fit missed: CV(RMSE) 37.9% vs 25% threshold"; the UCI Korean steel-plant load chart. | "We also tested the method on real meter data from a Korean steel plant. Without production records, the fit missed our threshold. That is why UrjaLens asks the supervisor for a ten-second heat log." |
| 9 | 2:12–2:34 | Carbon page and the one-page worksheet PDF; zoom on the default-vs-actual box (EU default for India 3.859 t CO₂e/t against the worksheet's CBAM embedded 1.017); amber "not a declaration" banner. | "For the export buyer, UrjaLens prints a one-page emissions worksheet for each grade, with the CBAM boundary kept honest. The EU default for these fittings from India is about three point nine tonnes of carbon dioxide per tonne. The worksheet estimate is far lower, but a buyer can use actual values only after verification." |
| 10 | 2:34–2:57 | Impact page: TN annual model ₹44.7 lakh/yr, 7.9% of the bill; capex stack (Full kit ₹7.0 L at Schneider India MRP, savings bundle ₹8.0 L, compliance ₹17.0 L); payback 8.7 months all-in. | "On the Tamil Nadu tariff, the annual model saves about forty-five lakh rupees a year, close to eight percent of the bill. All-in, with metering priced from Schneider's India list and the retrofits, it pays back in under nine months. The first step costs much less: a twenty-five thousand rupee Energy X-Ray from the utility's load-survey file." |
| 11 | 2:57–3:13 | Single-line diagram: EasyLogic PM2230 at the incomer, PowerTag sensors on the furnace and feeders, one Panel Server per panel group, 4G edge adapter; "read-only" stamp. | "For a pilot, the metering is Schneider EasyLogic PM2230 at the incomer and PowerTag sensors on the furnace and feeders, through a Panel Server in each panel group. UrjaLens only reads. It never controls the furnace." |
| 12 | 3:14–3:30 | Closing card: "No Indian plant has run UrjaLens yet", the ask, the live demo URL and GitHub link. | "No Indian plant has run UrjaLens yet. We are looking for one Coimbatore foundry for a read-only pilot: thirty days of bill and load-survey replay, then sensors. You can try the same plant, and the same heat, in the live demo." |

## Where the numbers come from

The film rounds some numbers for speech; the captions show the same rounding. The exact values and their sources:

| Spoken / captioned | Exact value | Provenance | Source in `urjalens/docs/VALIDATION.md` (and evidence file) |
|---|---|---|---|
| 36 minutes | hold 36 min vs 7 min practice, heat 20261128-02 | simulated | §3 "Lead heat" (`api/heat_detail_lead.json`, `api/overview.json` → `lead_heat`) |
| 660 vs 600 kWh/t | 660 kWh/t liquid vs FG260 practice target 600; 948 kWh | simulated | §3 "Lead heat" |
| about ₹750 on this heat | ₹748 (80 kWh after the practice hold, at each minute's ToD rate) | simulated | §3 "Lead heat" |
| about ₹8,000 a month | about ₹8,031/month for the cause if it recurs | simulated | §3 "Lead heat"; `api/actions_24h.json` |
| Tamil alert and receipt | "வேலை ஒப்படைக்கப்பட்டது: உற்பத்தி. நன்றி." ("Assigned to Production. Thank you.") | simulated | `bot_transcripts.md`, Tamil flow |
| 12 heats; 580 kWh; about ₹1,090 a day | ₹1,088/day = 580 kWh × ₹7.50 × 25%; no start moves out of the peak; 75-min cycle (p75 71 min rounded up on 5-min slots) | modelled | §5 (`api/schedule_tomorrow.json` → `explanation`) |
| about 34,900 kWh; 9.1%; 26 usable days | 34,913 kWh over 26 usable reporting days, 9.1% of the adjusted baseline | simulated | §4 headline (`api/mv.json` → `money`) |
| range 30,000 to 39,800 kWh | 90% regression-only range 29,987–39,839 kWh | simulated | §4 |
| fit missed (CV 37.9% vs 25%) | training CV(RMSE) 37.9%; holdout 27.95%; criterion 25% | measured | §1 |
| about 3.9 t CO₂e per tonne | EU default for India 3.859 t CO₂e/t (4.245 with the 2026 mark-up) vs worksheet CBAM embedded 1.017 | sourced / simulated | §10 (`api/carbon_passport_last_30d.json` → `default_comparison`) |
| about ₹44.7 lakh a year; 7.9% | ₹44.74 lakh/yr, 7.9% of the bill, TNERC HT Tariff I (T.O. 6 of 2025) | modelled | §6 |
| payback under 9 months | 8.7 months all-in on ₹32.0 lakh (4.1 months on the Full kit + savings bundle, ₹15.0 lakh) | modelled | §6 capex table |
| ₹7.0 L Full kit at Schneider India MRP | ₹5,15,603 MRP, ₹7.0 lakh installed planning figure (₹6.2–7.9 lakh) | sourced / assumption | §6 capex table |
| ₹25,000 Energy X-Ray | planning price | assumption | `ENERGY_XRAY_SAMPLE.md` |

## Notes for viewers

- Scene 1 says the batch was "waiting for moulds". That is the cause the twin injected in this scenario; power alone shows only the hold, and scene 4 says the supervisor checks the cause.
- The phone in scenes 4 and 6 is the in-app WhatsApp simulator, running the same bot code as the Meta webhook. No message goes to a real number, and no WhatsApp business number is registered.
- The Tamil copy is machine-drafted and awaits native-speaker review.
- The live demo uses the same frozen clock, so a judge can open https://urjalens-516836776248.asia-south1.run.app and find the same heat, plan and numbers.
