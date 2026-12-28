# UrjaLens: 90-day pilot plan and letter-of-intent template

**Status today:** there is no pilot site, customer or signed letter. Every UrjaLens saving so far comes from a **simulated** Coimbatore foundry. Real public data has only tested parts of the method: a Korean steel plant's meter, two factory machines, and the compressors on metro trains. This document is the plan we would run at the first Coimbatore foundry that agrees, and an **unsigned template** for that agreement.

**The steps, and where the plant can stop.**

1. **₹25,000 study** of the plant's own meter file, bills and heat log, with no hardware ([what it delivers](ENERGY_XRAY_SAMPLE.md)). The plant can stop after the study and keep the report.
2. **Starter kit**, about ₹3 lakh installed and ₹6,000 a month, only if the study shows a reason to measure more.
3. **Repairs only where the study and the meters find waste.** Compliance work only if the bill or the measured harmonics call for it.

The 90 days below start at step 2. The ₹6,000 a month has to be earned by the next-day plan and by savings that last after the one-off repairs; one warning a month does not pay it.

## 1. Purpose

Answer four questions on a real plant, in this order:

1. Does the data arrive complete and correct? (meter replay, heat log, sensors)
2. Does a production-adjusted baseline fit this plant well enough to measure a saving? (The Korean data without a heat log did not meet our criterion: CV(RMSE) 37.9% in training and 27.95% on unseen days, against a limit of 25%.)
3. Are the findings and the heat plan right and usable by the supervisor, without hurting output or quality?
4. Does the saving show up on the TNPDCL HT bill?

## 2. Site profile we are looking for

| Item | Preferred |
|---|---|
| Location | Coimbatore cluster (Tamil copy shipped) |
| Process | Grey and/or SG iron, coreless induction furnace, 0.5–3 t crucible |
| Connection | HT, TNERC HT Tariff I, contract demand 500–2,500 kVA |
| Shifts | One or two shifts, with a planned weekly shutdown day |
| People | Owner who signs; a shift supervisor on WhatsApp; a QA person; an electrical in-charge |
| Data | The owner's authorisation for the 15- or 30-minute load-survey file of the HT meter, the matching bills (3 months; 12 if a TN subsidy may be claimed, §6) and the heat log for the same days |

## 3. Plan

### Before day 1

- The plant authorises UrjaLens to receive the TNPDCL load-survey file (LOI clause 2). If the plant cannot get the file, we check access with the plant and its electrical integrator first, and then quote for logging from the day the meters go in. The Starter kit records from installation; it cannot recreate past months, and it may not see every load on the site.
- Each supervisor who will use the bot opts in on their own phone (LOI clause 4). The owner does not register numbers on their behalf.
- The pilot server starts from a **clean store**: only this plant's data, every row source-tagged, per-channel completeness reported, and no seeded twin history.
- **Five-minute user test** with 3 to 5 of the plant's own people, before any advice is acted on ([protocol](../USER_TRIAL.md)). Its counts are reported as they come, misses included.
- **Who reports that the moulds are ready** is agreed in writing (§3a).

### 3a. The moulds-ready signal

A meter cannot see the moulding line, so the timing advice depends on people:

1. The **moulding lead** reports a stop with a repair estimate, then the restart and the mould sets ready against the heat queue.
2. The **supervisor** confirms that information, and confirms the furnace is hot, fully tapped and cleared to idle.
3. **Missing, old or conflicting information means no timing advice.** UrjaLens says why it is silent.

In shadow operation (days 31 to 60) we record, for each report: the time it came in, the predicted and the actual ready time, the supervisor's overrides and the reports that were late or never came. The ₹2 lakh "furnace lid repair and pour-ready signal" line in the plan covers the lid repair and this signal together. In the Factory Lab the moulding report is simulated.

A question about a hazard (wet or damp charge, an interlock, cooling) always gets the site-procedure answer and a referral to the supervisor, and nothing else.

### Days 1–30: read-only baseline

| Work | Output |
|---|---|
| Energy X-Ray: replay 1–3 months of the TNPDCL load-survey file through `realdata.load_survey`; check against the bills (`ENERGY_XRAY_SAMPLE.md`) | Load profile, MD history, ToD split; first bill-based findings (base load, peak share, MD against the floor, PF tier) |
| Confirm every tariff element on the plant's bills (`TN_TARIFF_SHEET.md` checklist) | Plant-specific tariff in `config.py` |
| Survey and install metering in one planned shutdown (`HARDWARE_BOM_AND_INSTALLATION.md`) | Commissioned meters posting to the pilot server with `measured` provenance; the boundary reconciliation against M0 |
| **Harmonics at commissioning.** Compliance is judged at the point of common coupling on the HT side, with a class A power-quality meter, as the TN Supply Code sets out (T.O. 7 of 2026 §3.1.1.2). The integrator records that measurement, or the utility's own if it has one; the PM2230 at M1 only shows the plant's own distortion on the low-voltage side | Harmonics record at the HT supply point; decides whether APFC needs detuning and whether an active filter is needed |
| **Obtain the furnace OEM's written coil-cooling after-run requirement** | Sets the cooling finding's threshold; no cooling advice before it exists |
| Start the WhatsApp heat log (`H 7 SG 1450`) and a daily quality log | Heat-level SEC; good tonnes, rejects, tap temperature per heat |
| Detectives run, but no actions are sent | False-alarm count per shift on an untouched plant |

### Agreed in writing by day 30 (before any action is adopted)

| Item | What is fixed in advance |
|---|---|
| Comparison groups | Results are compared **by grade (FG / SG) and by shift**, not only as plant totals, so a change in grade mix or shift pattern cannot pass for a saving |
| "Within the baseline band" | For each quality and output measure in §4: the **denominator** (for example good tonnes per production day, rejects ÷ poured weight), the baseline window (days 1–60) and the **tolerance** (for example the baseline mean ± 2 standard deviations of daily values). Fixed before adoption; not changed after the results are seen. |
| Operator override | The supervisor may reject or change any plan or action for production, safety or quality reasons, with no penalty. Each override is logged with a reason (moulds, crew, ladle, order, other). |
| Alert outcomes | Every alert is recorded as one of: confirmed true, **confirmed false**, already known, or **unanswered**. False and unanswered alerts are counted separately. |

### Days 31–60: shadow scheduling

| Work | Output |
|---|---|
| The bot sends the next production day's plan each evening; the supervisor keeps the usual practice and marks whether the plan was feasible | Plan feasibility rate; reasons for rejection (moulds, crew, ladle, orders) |
| Detective findings go to the supervisor for confirmation (true / false / already known) | Precision of each detective on this plant; false and unanswered counts |
| Mould reports and holding warnings run in shadow: the warning is sent, the usual practice is kept | Late or missing reports; ready-time error; warnings that were feasible; unanswered warnings (each counted separately) |
| Fit the whole-facility baseline on days 1–60 | R², CV(RMSE), NMBE on real data, with excluded days listed |

### Days 61–90: adopted actions

| Work | Output |
|---|---|
| The owner chooses measures (for example compressor switch-off, leak survey, cooling interlock check against the OEM requirement, holding-time discipline) | Dated adoption log |
| Plans are approved in the bot and followed where feasible; overrides logged | Approved plans by `plan_id`; peak-band kWh; override log |
| M&V reporting period | Estimated avoided kWh with its uncertainty band, by grade and shift as agreed; bill check of energy and demand charges |

## 4. What is measured

| Measure | Definition | Source | Target to continue |
|---|---|---|---|
| Data completeness | Share of minutes with meter data, per channel per day | Ingest store | ≥ 95% on ≥ 90% of days |
| Heat-log coverage | Logged heats ÷ detected heats | Bot + heat detection | ≥ 90% |
| Heat detection | Detected heats matching the furnace logbook for a 20-heat sample | Logbook check | ≥ 95% matched |
| Good tonnes | Accepted castings weight per production day, by grade and shift | QA / despatch | Within the baseline band agreed by day 30 |
| Rejects and rework | Rejected and reworked weight ÷ poured weight, by grade | QA | Within the baseline band agreed by day 30 |
| Tap-temperature conformity | Share of heats tapped inside the grade's temperature window | Heat log or pyrometer record | Within the baseline band agreed by day 30 |
| Delivery | Orders despatched on the promised date | Despatch register | No worse than the baseline period |
| Mould reports | Reports received ÷ moulding stops; median error of the predicted ready time | Bot log against the moulding log | Reported; sets whether timing advice stays on |
| Energy | Whole-facility kWh against the production-adjusted baseline, with 90% band, reconciled to M0 | M&V | Saving larger than its band |
| Demand charges | Billed kVA and demand charge per month | HT bill | No new MD above the 90% floor caused by plans |
| Detective precision | Confirmed true ÷ (confirmed true + confirmed false) | Supervisor replies | ≥ 70% |
| Confirmed false alerts | Alerts the supervisor marked false, per shift | Supervisor replies | Limit agreed with the supervisor by day 30 |
| Unanswered alerts | Alerts with no reply within the shift, per shift | Bot log | Reported separately; a high count is a usability finding, not a precision result |
| Overrides | Plans or actions changed or rejected by the supervisor, with reasons | Bot log | Reported; no target |
| Harmonics | Current distortion (TDD) at the point of common coupling on the HT side against IEEE 519; THD at M1 as the plant's own trend | Class A power-quality meter at commissioning; PM2230 after | Reported; sizes APFC/filter |

## 5. Who signs off

| Role | Signs off on |
|---|---|
| Owner | Scope, data sharing, which measures to adopt, continuation, the day-90 decisions |
| Production supervisor | Plan feasibility; whether findings were true; overrides |
| QA in-charge | The quality gate: good tonnes, rejects, tap temperature |
| Qualified electrical integrator | Site metering design, isolation, installation, THD measurement, commissioning certificate |
| Furnace OEM | The written coil-cooling after-run requirement |
| UrjaLens | Data quality report, M&V report, bill reconciliation |

## 6. Day 90: who decides to go on, and by what test

**The owner decides**, with the QA in-charge's and the supervisor's sign-off (§5). The pilot continues to a paid agreement only if all of these hold:

1. Data completeness and heat-log coverage met the targets in §4 for the last 30 days, and at least 95% of a sample of at least 20 logged heats were matched by heat detection.
2. The baseline fit on real data meets the prototype criteria (daily CV(RMSE) ≤ 25%, NMBE within ±10%), or the parties agree a different, documented method.
3. QA signs that output (good tonnes), rejects and tap-temperature conformity stayed within the bands agreed by day 30, by grade, and delivery was no worse than before.
4. The bill reconciles with M0, the estimated energy saving is larger than its 90% band, and the bill shows no new demand charge caused by the plans.
5. The supervisor wants to keep using the bot (a yes/no recorded at day 90).

**Otherwise the plant watches longer or stops.** These are tests for the pilot as a whole; whether a single day's saving counts is decided by the stricter day rule in the savings method (each detected heat weighed, no meter gap over five minutes).

Decisions taken at day 90 whatever the result:

- **Contract-demand right-sizing.** With 3 months of measured MD, decide whether to apply to TNPDCL to lower the contract demand (billable demand is the higher of recorded kVA and 90% of contracted demand, T.O. 7 of 2026 §3.1.1.7). Check the TN Supply Code procedure for reducing demand and the excess-demand levy first. An owner option, not part of the UrjaLens saving.
- **TN subsidy, if the plant wants it.** The TN PEACE implementation subsidy needs an energy audit by a BEE-empanelled auditor, at least 10% energy saved against the **preceding 12 months' average**, and an application no earlier than three months after implementation (TN single-window portal). So the plant **keeps 12 months of bills as its baseline** from now. BEE ADEETIE (interest subvention) needs at least 10% sustained savings and an eligible bank loan; Coimbatore foundries are listed among its target clusters in a TERI newsletter, to be confirmed with BEE. Neither is assumed in the business case.
- **Metering:** keep, extend or remove the kit.
- **Meter placement**, fixed in the study: PowerTag Rope on the 50 Hz input of the furnace converter, only where that input is 480 V or less (its data sheet: 173 to 480 V between phases). Above 480 V the furnace needs a different meter, with its own price, chosen in the study. Harmonic compliance is judged at the point of common coupling on the HT side, by the utility's power-quality meter, not at the low-voltage incomer.

If a criterion fails, the report says so and the plant keeps the data and the findings.

## 7. Data and safety terms (summary)

- The plant owns its data. UrjaLens uses it only for this pilot and publishes results only anonymised and with written permission.
- Personal data (supervisors' phone numbers, names in the heat log and messages) is processed only with the person's consent under the Digital Personal Data Protection Act, 2023 and its Rules, for the purpose stated in the LOI; each person can withdraw consent (STOP on WhatsApp).
- UrjaLens is read-only and never writes to the furnace, APFC or any controller.
- The integrator owns isolation and electrical work; coil cooling follows the furnace OEM's written requirement.
- Either party can stop the pilot with 7 days' notice; installed metering stays with the plant if the plant paid for it.

---

## 8. Letter of intent: TEMPLATE (unsigned)

> **TEMPLATE. NOT SIGNED. NO PLANT HAS AGREED TO THIS.** Blanks are shown as `________`. This is not a contract.

**Letter of intent for a 90-day UrjaLens pilot**

Date: `________`

From: `________` (name of foundry), `________` (address), Coimbatore, Tamil Nadu
HT service connection number: `________` · Contract demand: `________` kVA · Tariff category: `________`

To: Hemanth Chilakala, UrjaLens, hemanthiam@gmail.com

1. **Intent.** We intend to host a 90-day, read-only pilot of UrjaLens at our plant, starting on or about `________`, on the terms in the UrjaLens pilot plan dated `________`.
2. **Data we will share.** (a) We **authorise UrjaLens to receive the TNPDCL load-survey file** of our HT service connection for `________` months, from TNPDCL or from our own meter download, and will give TNPDCL any consent it needs; (b) HT bills for `________` months; (c) a daily heat log (heat number, grade, weight) sent on WhatsApp by our supervisors; (d) a daily quality log (good tonnes, rejects, rework, tap temperature).
3. **Metering.** We agree / do not agree (strike one) to the installation of the metering kit listed in the pilot plan during a planned shutdown on `________`, by `________` (licensed electrical contractor), who will be responsible for the site metering design, isolation, THD measurement and commissioning. Cost borne by: `________`. The furnace OEM's written coil-cooling after-run requirement will be provided by: `________`.
4. **People and consent.** Owner contact: `________`. Production supervisor(s): `________`. QA in-charge: `________`. Electrical in-charge: `________`. **Each supervisor gives their own WhatsApp opt-in** to receive messages from UrjaLens (by sending "Hi" to the UrjaLens number or signing the line below), and can stop at any time by sending STOP. We will not register anyone's number without their opt-in.
   Supervisor opt-in: "I agree to receive work messages from UrjaLens on WhatsApp at this number." Name `________` · Phone `________` · Signature `________` · Date and time `________`
5. **Personal data.** UrjaLens will process supervisors' names, phone numbers and messages only for this pilot, with each person's consent under the Digital Personal Data Protection Act, 2023, and will delete them on withdrawal of consent or at the end of the pilot unless we agree otherwise in writing.
6. **Quality gate.** Before any action is adopted (by day 30), our QA in-charge and UrjaLens will agree in writing the denominators and tolerances of the baseline band. At day 90 our QA in-charge will confirm whether good tonnes, rejects and tap-temperature conformity stayed within that band, by grade.
7. **Confidentiality.** Our data stays ours. Results may be shared only anonymised and with our written consent.
8. **No obligation.** This letter records intent only. It creates no obligation to buy any product or service. Either party may withdraw with 7 days' written notice.
9. **Fees.** Pilot fee: `________` (for example ₹0, or the ₹25,000 Energy X-Ray price, which is an assumption in the UrjaLens plan).

For the foundry: Name `________` · Designation `________` · Signature `________` · Seal `________`

For UrjaLens: Name `________` · Signature `________`

> **TEMPLATE. NOT SIGNED.**

---

## Sources

Content paraphrased. Details in [`SOURCES_R2.md`](SOURCES_R2.md).

- TNERC Suo-motu T.O. No. 7 of 2026, §3.1.1.2 (harmonics, IEEE 519 through the TN Supply Code) and §3.1.1.7 (90% floor): [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf).
- TN PEACE terms (BEE-empanelled auditor; at least 10% saving against the last 12 months' average; apply after three months): [TN single-window portal](https://tnswp.com/DIGIGOV/TN-pages/msme-tnswp.jsp?pagedisp=static); [TN MSME scheme compendium, p.56](https://msmeonline.tn.gov.in/images/TN_Schemes_Booklet_Draft_09072022_v10.pdf).
- BEE ADEETIE eligibility: [BEE scheme page](https://www.beeindia.gov.in/show_content.php?lang=1&level=1&lid=384&ls_id=234); target clusters: [SAMEEEKSHA newsletter, Mar 2026](https://sameeeksha.org/newsletter/SAMEEEKSH_March_Issue_2026.pdf) (secondary).
- WhatsApp opt-in must come from the recipient and name the business: [Meta, getting opt-in](https://developers.facebook.com/docs/whatsapp/overview/getting-opt-in).
- DPDP Rules 2025 notified, operationalising the DPDP Act 2023: [PIB, Nov 2025](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf).
