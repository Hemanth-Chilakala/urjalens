# UrjaLens demo film

[Watch the 4:17 walkthrough](https://urjalens-516836776248.asia-south1.run.app/demo.html) · 1080p · [English subtitles](../release/UrjaLens_Demo.srt)

The film combines the original narrated reference plant walkthrough with captioned experiments from December. The original narration uses the Microsoft Andrew neural voice. The new segments use instrumental audio. The WhatsApp conversations are simulations.

| Start | What to watch |
|---|---|
| 0:00 | Heat 2 held for 36 minutes. The supervisor checks the cause in Tamil. |
| 1:05 | [Factory Lab](https://urjalens-516836776248.asia-south1.run.app/lab) replays a separate shift. A later start for heat 3 saves 90.2 kWh while both shifts pour 12 heats. |
| 1:35 | The next-day plan moves 580 kWh out of peak. Both plans meet the same constraints. |
| 2:07 | The twin's production-adjusted savings and uncertainty range. |
| 2:29 | The Korean steel-plant fit misses its target. Training error is 37.9% and holdout error is 27.95%. |
| 2:42 | [Two public meter streams](../INDEPENDENT_EVIDENCE.md) test import accuracy. A separate [90-minute delay experiment](../WORKBENCH.md) shows why 15 of 30 pairs receive no savings credit. |
| 2:54 | Grade-level emissions worksheet and verification limits. |
| 3:16 | Annual model and the proposed Energy X-Ray. |
| 3:40 | Proposed Schneider metering and the request for one pilot site. |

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

The published readings are attributed to Flynn, Murphy, Walsh and Riordan (2026), [CC BY 4.0](https://doi.org/10.5281/zenodo.19180972), and the [UCI steel dataset](../../data/public/uci_steel_industry/README.md). Foundry interventions, production and quality remain simulated. Tamil wording awaits native-speaker review.
