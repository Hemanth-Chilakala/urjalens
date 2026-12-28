# UrjaLens: hardware BOM and installation method statement

**Status:** candidate design for a pilot at the **simulated** Coimbatore foundry used by the prototype (1,900 kVA contract demand, one 1.5 t crucible on a 1,200 kW medium-frequency supply). No hardware has been bought or installed and no panel has been surveyed. Schneider prices are **MRP from Schneider Electric India's price list w.e.f. 15 Jan 2026** (Sources [S1]). Every non-Schneider figure is a **planning assumption with no quote**. A qualified electrical integrator owns the site design, isolation, permits, phase/CT/voltage checks and commissioning; UrjaLens supplies the register map and acceptance checks.

Single-line diagram: [`hardware/UrjaLens_Single_Line_Diagram.png`](hardware/UrjaLens_Single_Line_Diagram.png).

![Single-line diagram](hardware/UrjaLens_Single_Line_Diagram.png)

---

## 0. Cheapest path first: Energy X-Ray, no hardware

Before any sensor is bought, UrjaLens can replay the **TNPDCL load-survey file** of the HT meter (M0) and a **heat log** kept by the supervisor. That gives tariff exposure by ToD band, maximum demand against the 90% floor, a contract-demand right-sizing check, PF against its compensation tier, night and Sunday base load, a bill reconciliation and heats per day against load. It cannot localise an idle compressor, measure a furnace hold or see a cooling after-run; those need the sensors below. What the X-Ray delivers, its labour-days and a sample findings page are in [`ENERGY_XRAY_SAMPLE.md`](ENERGY_XRAY_SAMPLE.md). The decision to buy the Starter or Full kit is taken at the end of the X-Ray, and the plant can stop there.

**Getting the file.** We ask the plant for the load-survey export of its HT meter, with its authorisation. If the plant cannot get one, we check access with the plant and its electrical integrator first, and then quote for logging from the day the meters go in. The Starter kit records from installation only: it cannot recreate past months, and it may not see every load on the site.

## 1. Metering boundary

**M0, the TNPDCL tariff meter, is the bill boundary.** Its 15-minute (or 30-minute) load-survey file is the record the bill is computed from, and every site total and every rupee saving is reconciled to it. The UrjaLens meters add one-minute resolution and per-load detail; they do not replace M0.

A PM2230 is a Class 0.5S meter, but wired to existing panel CTs of class 1 the measurement is **not bill-grade**. Use M1 for shape, minute data and PF, and as the plant's own view of distortion on the low-voltage side; use M0 for billed kWh and kVA. Harmonic compliance is judged at the point of common coupling on the HT side, not at M1 (§2.4).

The boundary depends on how the furnace is fed. The integrator confirms which case applies at the survey.

| Case | Furnace supply | What M1 (LT incomer) sees | Site total | Reconciliation against M0 |
|---|---|---|---|---|
| A | Furnace converter on the main LT bus (one transformer) | Whole LT site, furnace included | M0 | Daily and 15-minute: M0 − M1 should equal the estimated TR1 losses; flag a residual outside an agreed band (proposed ±2% of M0 per day). |
| B (drawn) | Dedicated furnace transformer TR2 from the HT bus | Auxiliaries only (TR1) | M0 | Synchronised branch totals: M0 − (M1 + M9) should equal the estimated TR1 + TR2 losses (if M9′ on the TR2 primary is used, TR1 losses only). Compare in M0's own 15/30-minute blocks after aligning clocks. |

**Furnace-only metering is labelled furnace-only.** M9 or M9′ alone never stands for the site total; M9′ on the TR2 primary sees TR2 and nothing else. M1 alone in case B never stands for the site total either.

## 2. Bill of materials, priced at MRP

Point tags (M0–M9) refer to the single-line diagram. "Group" is the panel group served by one Panel Server (§2.3).

| Point | Item | Schneider reference | Qty | MRP each (₹) | Location (group) | Why |
|---|---|---|---|---|---|---|
| M0 | Bill-grade interval data | None: TNPDCL HT tariff meter, MRI / load-survey file | – | – (no hardware) | HT metering cubicle | The record the bill is computed from. Imported offline by `realdata.load_survey` as 15/30-minute blocks. Needs the plant's authorisation and TNPDCL access. |
| M1 | Incomer energy meter | EasyLogic PM2230, **METSEPM2230D** | 1 | 40,550 | LT incomer, existing CTs; RS-485 to PAS600-A | kW, kvar, PF and THD to the 31st harmonic; Modbus RS-485. Gives `incomer_kw`, `incomer_kvar` and the THD that sizes APFC/filters. |
| – | Incomer CTs (only if there is no spare metering core) | Not specified (ratio, class, size from the survey) | 0 or 3 | Survey | LT incomer | The PM2230 needs 1 A or 5 A secondaries. New CTs mean a longer shutdown. |
| M9 | Furnace input sensor | PowerTag Energy Rope 2000 A, **A9MEM1593** | 1 | 71,558 | Furnace converter input (group A) | Furnace kW at one minute is the signal heat detection runs on. Only if the converter input is at or below 480 V and 2,000 A. |
| M9b | Second furnace sensor, **12-pulse supplies only** | PowerTag Energy Rope 2000 A, A9MEM1593 | 0 or 1 | 71,558 | Second converter-transformer secondary (group A) | A 12-pulse supply has two secondaries; one Rope sees half the furnace. |
| M9′ | Furnace metering, alternative | EasyLogic PM2230, METSEPM2230D, on HV CT/PT | 0 or 1 | 40,550 + HV CT/PT (survey) | TR2 primary | When the converter input is above 480 V, or as the 12-pulse alternative. Sees TR2 only. |
| M2 | Sand plant and moulding | PowerTag Energy Rope 600 A, **A9MEM1591** | 1 | 63,853 | Sand-plant MCC incomer (group B) | About 110 kW, above a 160 A breaker at 415 V. Needed for the demand-spike finding. |
| M3–M6 | Fettling and shot blast (M3), dust collector (M4), lighting and fans (M5), office (M6) | PowerTag Energy F160, **A9MEM1580** | 4 | 32,616 | Main LT panel / MCC (group B) | Feeder energy on breakers up to 160 A. Idle and anomaly detectives. |
| M7–M8 | Air compressor(s) (M7), cooling tower and coil pumps (M8) | PowerTag Energy F160, A9MEM1580 | 2 | 32,616 | Compressor house and cooling-tower panel (group C) | Idle, leak and cooling detectives. |
| – | Panel Server, one per panel group | EcoStruxure Panel Server Universal **PAS600** (100–277 V AC/DC), or PAS600L (24 V DC), same MRP | 1–3 | 47,982 | Groups A, B, C, each within 3 m of its PowerTags | Receives PowerTag wireless data; PAS600-A is also the RS-485 Modbus master for M1; all expose Modbus TCP over Ethernet. |
| – | Backhaul and edge adapter | Industrial 4G router with a small Linux runtime (not Schneider) | 1 | Planning assumption, ₹40,000–80,000 with the edge box | Near group A or the main LT panel | Polls Modbus TCP, averages to one minute, posts the ingest JSON, stores and forwards during outages. |
| – | Installation and commissioning | Qualified electrical integrator | 1 job | Planning assumption, ₹50,000–1,50,000 | Site | Survey, one planned shutdown, wiring, Ethernet between groups, register mapping, acceptance tests. |

**Price rules.** The list says the invoice is MRP less the applicable channel discount plus GST, and may not exceed MRP. So for Schneider items MRP is the ceiling and the discount is unknown. GST at 18% is added here only to the non-Schneider lines (router, edge box, installation), which are planning assumptions.

### 2.1 Starter kit: furnace and incomer

M0 load survey + M1 (PM2230 at the LT incomer) + M9 (Rope 2000 A on the furnace converter input) + PAS600-A at the furnace converter panel, with RS-485 from the PM2230 to PAS600-A. RS-485 has no 3 m limit, so the Panel Server sits next to the Rope.

| Line | MRP (₹) |
|---|---|
| PM2230, METSEPM2230D | 40,550 |
| PowerTag Energy Rope 2000 A, A9MEM1593 | 71,558 |
| Panel Server PAS600 | 47,982 |
| **Schneider hardware at MRP** | **1,60,090** |
| 12-pulse furnace: add one Rope 2000 A (M9b) | + 71,558 (total 2,31,648) |

| Installed cost (planning) | Low | High |
|---|---|---|
| Schneider hardware at MRP | 1,60,090 | 1,60,090 |
| 4G router + edge box (assumption) | 40,000 | 80,000 |
| Installation, one shutdown (assumption) | 50,000 | 1,00,000 |
| GST 18% on the two lines above | 16,200 | 32,400 |
| **Total if bought at MRP** | **2,66,290** | **3,72,490** |

The planning range is **about ₹2.7–3.7 lakh installed at MRP (planning figure ₹3.0 lakh)**. A channel discount on the Schneider items would lower it.

### 2.2 Full kit: all nine points

All of M0–M9 with three Panel Servers (one per group, §2.3).

| Line | Qty | MRP (₹) |
|---|---|---|
| PM2230, METSEPM2230D (M1) | 1 | 40,550 |
| PowerTag Energy Rope 2000 A, A9MEM1593 (M9) | 1 | 71,558 |
| PowerTag Energy Rope 600 A, A9MEM1591 (M2) | 1 | 63,853 |
| PowerTag Energy F160, A9MEM1580 (M3–M8) | 6 | 1,95,696 |
| Panel Server PAS600 (A, B, C) | 3 | 1,43,946 |
| **Schneider hardware at MRP** | | **5,15,603** |
| 12-pulse furnace: add M9b | 1 | + 71,558 (total 5,87,161) |
| Each extra panel group found at the survey | 1 PAS600 | + 47,982 |

| Installed cost (planning) | Low | High |
|---|---|---|
| Schneider hardware at MRP | 5,15,603 | 5,15,603 |
| 4G router + edge box (assumption) | 40,000 | 80,000 |
| Installation and Ethernet between groups (assumption) | 50,000 | 1,50,000 |
| GST 18% on the two lines above | 16,200 | 41,400 |
| **Total if bought at MRP** | **6,21,803** | **7,87,003** |

The planning range is **about ₹6.2–7.9 lakh installed at MRP (planning figure ₹7.0 lakh)**. A channel discount on the Schneider items would lower it. The engine uses the Full kit planning figure of ₹7.0 lakh. Paybacks from the yearly model ([VALIDATION](../VALIDATION.md) §6), for the Full kit, savings bundle and compliance items together (₹32.0 lakh): **13.2 months in the middle estimate**, 11.6 months if every fix is kept up, and 23.8 months if half of that saving arrives. For the Full kit and savings bundle alone (₹15.0 lakh): 6.2, 5.5 and 11.2 months.

### 2.3 Panel Server placement (3 m rule)

Schneider India specifies at most **3 m** between a PAS600 and its wireless devices (FAQ000240506, citing the PowerTag system design guide DOCA0194EN; Sources [S2]). In a foundry the furnace panel, the MCC, the compressor house and the cooling-tower panel are tens of metres apart, so one Panel Server cannot serve the plant.

| Group | Panel Server | Wireless devices within 3 m | Wired devices |
|---|---|---|---|
| A, furnace converter panel | PAS600-A | M9 (and M9b if 12-pulse) | M1 PM2230 on RS-485 Modbus |
| B, main LT panel / MCC | PAS600-B | M2, M3, M4, M5, M6 | – |
| C, utilities (compressor house, cooling-tower panel) | PAS600-C | M7, M8 | – |

The groups are an assumption about the simulated plant. The survey records where each feeder breaker actually sits; each further group adds one PAS600. A PAS600 supervises up to 64 devices (Sources [S4]), so count is not the limit; distance is. For a group with PowerTags only, the cheaper Panel Server Entry PAS400 (₹29,078 MRP) may be enough, as it handles wireless devices but not RS-485 meters (Sources [S5]); confirm on its datasheet before using it.

### 2.4 Furnace input: 6-pulse or 12-pulse

The survey records the converter's **pulse number**, the converter transformer's **secondary voltages** and the input current. Then:

| Found at survey | Furnace metering |
|---|---|
| 6-pulse, one secondary, ≤ 480 V and ≤ 2,000 A | One Rope 2000 A (M9) |
| 12-pulse, two secondaries, each ≤ 480 V and ≤ 2,000 A | Two Ropes, one per secondary (M9 + M9b, + ₹71,558 MRP); the edge adapter sums them into `furnace` |
| Secondaries above 480 V, or Ropes not practical | M9′: PM2230 on the TR2 primary with HV-rated CT/PT (sees TR2 only) |
| The furnace panel has its own kW meter with Modbus | Read it over Modbus RS-485 into PAS600-A, **read-only**, with the furnace OEM's written agreement and register map; check its accuracy class |

Harmonics to check at commissioning: **5th/7th (6-pulse) or 11th/13th (12-pulse)**.

**What the Rope can and cannot do here.** Its datasheet gives 173 to 480 V AC phase to phase, a 50 or 60 Hz network, and class 1 active energy to IEC 61557-12. It logs energy, power, current, voltage and power factor, and **no harmonics** (Sources [S7]). So it goes only on the 50 Hz input side of the converter, never on the medium-frequency output. Schneider states no accuracy for the strongly distorted current a converter draws, so the commissioning check compares M9 with M1 or a clamp meter, and the harmonics are measured as below.

**Meter placement, in one line for every document:** the PowerTag Rope goes on the 50 Hz input of the furnace converter, only where that input is 480 V or less (data sheet: 173 to 480 V between phases). Above 480 V the furnace needs a different meter, with its own price, chosen in the study. Harmonic compliance is judged at the point of common coupling on the HT side, by a class A power-quality meter, not at the low-voltage incomer: the TN Supply Code, regulation 4(1)(iv) as amended in 2022, has the utility measure there for a week (Sources [T3]).

### 2.5 Retrofits (sized from measured data, not in the kit)

UrjaLens does not install these; it measures before and after. All figures are planning assumptions with no quote, held in the engine's `Commercials` configuration and reported in VALIDATION §6.

| Retrofit | Group | Planning ₹ | Schneider reference | Sized from |
|---|---|---|---|---|
| Cooling VFDs and pump/fan interlock | Savings bundle | 3,00,000 | Altivar drive for pumps and fans (model from motor kW; verify the India variant) | Cooling-channel kW and the furnace OEM's minimum coil flow and after-run |
| Leak survey and repair | Savings bundle | 1,50,000 | Not Schneider | Leak index |
| Compressor auto-stop and sequencing | Savings bundle | 1,00,000 | Not specified | Compressor channel |
| Furnace lid repair and pour-ready signal | Savings bundle | 2,00,000 | Not Schneider | Holding minutes |
| Lighting timers | Savings bundle | 50,000 | Not specified | Lighting channel |
| APFC with detuned reactors | Compliance, not credited to TN savings | 6,00,000 | VarSet, 7% detuned | Measured kvar profile and THD at M1 |
| Active harmonic filter | Compliance, only if the measured distortion fails | 11,00,000 | AccuSine PCS+ | Current distortion (TDD) at the point of common coupling on the HT side against IEEE 519, with a class A power-quality meter. M9 (Rope) measures no harmonics |

On the TN kWh tariff, PF correction saves no bill money while the monthly PF stays at or above 0.90 (T.O. 7 of 2026 §3.1.1.6). The reason to budget APFC and a filter is compliance: §3.1.1.2 of the order makes IEEE 519-2014 harmonic limits statutory through the TN Electricity Supply Code, and TNPDCL HT bills carry a "Harmonics Compensation Charges" line (Sources [T1], [T2]). Under the Supply Code, a plant above the limit gets a notice to fit filters within 6 months, then pays 1% to 10% of its monthly current consumption charges, stepped by how far it is over, for up to 12 months, and then faces disconnection (Sources [T3]). So the filter earns no modelled saving only for a plant that is within the limit; a plant already paying that penalty would save it. Plain capacitors on an induction-furnace bus can resonate with converter harmonics, so APFC is detuned and both items are sized only after THD is measured. Never stop coil cooling on UrjaLens advice alone.

### 2.6 Where Schneider EcoStruxure Energy Hub fits

| | Schneider metering + Panel Server | EcoStruxure Energy Hub (Schneider) | UrjaLens |
|---|---|---|---|
| Role | Measures and concentrates energy data | Cloud energy monitoring: consumption, cost and system status dashboards | Foundry layer: heat detection and heat log, a named owner per finding, the next-day ToD heat plan, production-adjusted M&V, the per-grade emissions worksheet, WhatsApp for the supervisor |
| Status here | Proposed for the pilot | Existing Schneider product; not used by the prototype | Built on simulated data |

Energy Hub receives Panel Server data when the cloud connection is enabled (shown by Schneider for PAS800; to confirm for PAS600, Sources [S6]). Running both from one Panel Server, or UrjaLens reading from Energy Hub, is **proposed interoperability, not built**.

---

## 3. Method statement

### 3.1 Roles

| Role | Responsibility |
|---|---|
| Plant owner | Approves the scope, the shutdown date and data sharing; authorises the TNPDCL load-survey file; signs the pilot letter. |
| Plant electrical in-charge | Provides drawings, the CT/PT schedule, permits and access; confirms which loads may be switched off. |
| Qualified electrical integrator (licensed contractor) | **Owns the site-specific metering design, isolation, lock-out/tag-out, live-working decisions, wiring, phase/CT/voltage checks and the electrical test certificate.** Follows the Central Electricity Authority safety regulations and the plant's permit-to-work system. |
| UrjaLens | Supplies the BOM, register map and acceptance tests; configures the edge adapter and ingest key; never operates switchgear. |
| Furnace OEM (by phone or document) | Confirms the converter input voltage, current and pulse number, any Modbus access to its own meter, and the coil-cooling after-run requirement in writing. |

### 3.2 Steps, with shutdown needs

| Step | Work | Shutdown? | Notes |
|---|---|---|---|
| 0 | **Site survey.** Read the HT bill and contract demand; photograph the single-line diagram; record the LT incomer rating, CT ratios, class and spare cores, the PT arrangement, feeder breaker ratings and cable sizes, and **where each feeder breaker physically sits**; record the furnace supply arrangement (case A or B), the converter's **pulse number** and the **secondary voltages** from the nameplates; check 4G signal at each panel. | No | Decide M9 / M9 + M9b / M9′ / furnace-panel Modbus, the panel groups (one PAS600 each) and the Flex count. |
| 1 | **Load-survey replay (M0).** Obtain 1–3 months of the TNPDCL load-survey file with the plant's authorisation; import with `realdata.load_survey` (offline file path, 15/30-minute blocks). | No | This is the Energy X-Ray (§0). |
| 2 | **Mount the Panel Servers and the 4G router**, each PAS600 within 3 m of its PowerTags, in a spare compartment or a separate enclosure. Run each supply from a protected, labelled circuit. Lay Ethernet between groups and RS-485 from M1 to PAS600-A. | Only for connecting the supplies, unless the integrator permits a live spare way | No connection to any control circuit. |
| 3 | **Rope coils.** Clip the PowerTag Energy Rope coils (M2, M9, M9b) around the cables. | Only where the product rating and the integrator's live-working rules allow; otherwise in step 4 | Only the Rope coils clip on. Rope voltage connections wait for step 4. |
| 4 | **Planned shutdown** (typically a Sunday, 2–4 h, confirmed by the integrator): isolate, lock out and prove dead; connect M1 to the CT secondaries via shorting test blocks and its voltage inputs via fused taps; mount the PowerTag Energy F160 sensors (M3–M8) on the breaker terminals; make the Rope voltage connections; M9′ if needed. | **Yes** | Never open a CT secondary under load. The furnace and cooling circuits stay as the OEM designed them. |
| 5 | **Re-energise and commission** (integrator): pair each PowerTag with its own group's Panel Server; set the PM2230 CT ratio, wiring type and Modbus address; check phase rotation, CT polarity, voltage phase mapping and the sign of kvar; compare M1 kW with a clamp meter. Record THD at M1 as the plant's own reference, and the class A power-quality measurement at the point of common coupling on the HT side (the integrator's, or the utility's if available) against IEEE 519. | No | Record results on the commissioning sheet. |
| 6 | **Edge adapter and ingest:** configure the register map (§3.3), the plant's ingest key and the gateway id; post one test minute and confirm `accepted` and the `measured` provenance label. The pilot server **starts from a clean store**: source-tagged data, per-channel completeness, and no seeded twin history. | No | The demo server uses `simulated`; a pilot server sets `INGEST_PROVENANCE=measured`. |
| 7 | **Acceptance:** 7 days with ≥ 95% of minutes per channel; heat detection checked against the furnace logbook for 20 heats; the boundary reconciliation of §1 for the case found (M0 against M1, or against M1 + M9 / M9′, after the loss allowance, in M0's own 15/30-minute blocks). | No | Then start the pilot baseline (`PILOT_PLAN_AND_LOI_TEMPLATE.md`). |

### 3.3 Register mapping to the gateway JSON

The ingest API (`POST /api/ingest`, header `X-Api-Key`) accepts batches of 1–2,000 minute-aligned rows:

```json
{"gateway_id": "srimurugan-lt-01",
 "readings": [{"ts": "2026-11-28T14:32:00+05:30",
               "incomer_kw": 1436.0, "incomer_kvar": 291.6,
               "furnace": 1147.0, "sand_plant": 109.7, "fettling": 59.9,
               "dust_collector": 45.0, "compressor": 40.0, "cooling": 24.0,
               "lighting": 24.4, "office": 10.0}]}
```

These values are only an example of the format, not a reading from any plant. Each value is the **mean kW (or kvar) over the minute starting at `ts`**, IST, in the range 0–5,000. Unknown channels, non-finite values and future rows are rejected; a partial row keeps the other channels; resending a minute overwrites it, so retries are safe. The register column below is a map to fill in at commissioning, not a tested configuration.

| JSON channel | Device and point | Quantity to read | Conversion in the edge adapter | Register address |
|---|---|---|---|---|
| `incomer_kw` | PM2230, M1, via PAS600-A | Total active power | Average samples over the minute; W → kW if needed | From the PM2230 Modbus register list; fill in at commissioning |
| `incomer_kvar` | PM2230, M1 | Total reactive power | As above. The schema is 0–5,000 today, so a leading (negative) kvar cannot be sent: **open item** | As above |
| `furnace` | Rope 2000 A (M9, plus M9b if 12-pulse) via PAS600-A, or PM2230 (M9′), or the furnace panel's meter (read-only) | Total active power | Average over the minute; **sum M9 + M9b** for a 12-pulse supply | From the Panel Server Modbus table for that PowerTag's virtual slave id |
| `sand_plant` | Rope 600 A (M2) via PAS600-B | Total active power | As above | As above |
| `fettling`, `dust_collector`, `lighting`, `office` | F160 (M3–M6) via PAS600-B | Total active power | As above | As above |
| `compressor`, `cooling` | F160 (M7–M8) via PAS600-C | Total active power | As above | As above |
| (kept for a pilot) | PM2230, M1 | PF, THD current and voltage, kWh register | Not in the ingest schema yet: **open item** | As above |

Polling: every 5–10 s from each Panel Server over Modbus TCP; one-minute means posted every minute, or in batches after a 4G outage. Time sync by NTP on the router (needed to align with M0's blocks). One ingest key per gateway, rotated on handover.

---

## 4. Safety rules

- UrjaLens is **read-only**. It never writes to the furnace power supply, the APFC controller, drives or any PLC. A Modbus read of the furnace panel's meter uses read function codes only.
- Isolation, lock-out/tag-out, proving dead and any live working are the qualified integrator's decisions under the site permit system.
- CT secondaries are shorted through test blocks before any meter wiring is disconnected.
- Coil cooling is never switched off on UrjaLens advice. The cooling finding asks maintenance to check the after-run interlock against the furnace OEM's written requirement.
- Wireless sensors and the Panel Servers are installed outside the furnace's magnetic field and away from the coil and busbars, as the integrator judges.

---

## 5. Assumptions to confirm on site

| Assumption | Why it matters | How to confirm |
|---|---|---|
| Case A or case B (dedicated TR2) | Sets the boundary and reconciliation (§1) | Single-line diagram; HT panel |
| Converter pulse number and secondary voltages; input ≤ 480 V and ≤ 2,000 A | One Rope, two Ropes, M9′ or the furnace meter (§2.4) | Converter and converter-transformer nameplates; OEM manual |
| Physical location of each feeder breaker | Number of panel groups and PAS600s (3 m rule) | Walk-down at the survey |
| LT incomer rating and spare metering CT cores, and their class | New CTs and a longer shutdown; M1 accuracy | CT schedule, panel inspection |
| Feeder breaker ratings ≤ 160 A for M3–M8 | PowerTag F160 applies only up to that rating | Breaker nameplates |
| Sand plant about 110 kW | Rope 600 A vs F160 | Breaker and motor list |
| 4G signal at the panels | Store-and-forward copes with gaps, not with no signal | Phone test at each panel |
| TNPDCL access to the load-survey file | M0 is the bill boundary | Plant authorisation; TNPDCL section office |
| Coil-cooling after-run duration | Sets the cooling detective's threshold | Furnace OEM, in writing |
| Existing harmonics | Sizes VarSet detuning or AccuSine; resonance risk | Class A power-quality meter at the point of common coupling on the HT side, against IEEE 519; the utility's report if it has measured the plant |
| Channel discount and installation cost | Moves the installed cost within §2.1–2.2 | Distributor and integrator quotes |

---

## Sources

Content paraphrased. Full list with what each source confirms: [`SOURCES_R2.md`](SOURCES_R2.md).

- [S1] Schneider Electric India, PMS & Metering price list w.e.f. 15 Jan 2026 (MRP; invoice rule), [distributor-hosted PDF](https://indersonsindia.com/wp-content/uploads/2026/01/Schneider-PMS_Metering-Products_Pricelist-JAN-2026.pdf).
- [S2] Schneider India [FAQ000240506](https://www.se.com/in/en/faqs/FAQ000240506/): 3 m between PAS600 and wireless devices (DOCA0194EN).
- [S3] [PAS600 product page](https://www.se.com/in/en/product/PAS600/ecostruxure-panel-server-universal-wireless-concentrator-modbus-gateway-110277-vac-dc/); [PAS600L](https://www.se.com/in/en/product/PAS600L/ecostruxure-panel-server-universal-wireless-concentrator-modbus-gateway-24-vdc/).
- [S4] Schneider [FAQ000247732](https://www.se.com/es/es/faqs/FAQ000247732/): up to 64 devices per PAS600/PAS800.
- [S5] [Schneider EcoStruxure Panel Server selection guide](https://download.se.com/files?p_Doc_Ref=CA908058E&p_File_Name=CA908058E.pdf&p_enDocType=User+guide): Panel Server models and the devices each one supports.
- [S6] [EcoStruxure Energy Hub IT and Security Guide](https://download.se.com/files?p_Doc_Ref=EEH_IT_Security_Guide&p_enDocType=Brochure); [FAQ000279792](https://www.se.com/be/en/faqs/FAQ000279792/).
- [S7] [PowerTag Rope 2000 A datasheet, A9MEM1593](https://www.se.com/in/en/product/download-pdf/A9MEM1593): 173–480 V AC phase to phase, 50/60 Hz, class 1 active energy (IEC 61557-12), no harmonic measurement.
- Product pages: [PM2230D, India](https://www.se.com/in/en/product/METSEPM2230D/easylogic-pm2230-power-energy-meter-up-to-31sth-lcd-rs485-class-0-5s/); [A9MEM1593 (480 V rating)](https://www.se.com/uk/en/product/A9MEM1593/energy-sensor-powertag-rope-2000a-3p-3p%2Bn-top-and-bottom-position/); [PowerTag Rope instruction sheet GDE25175](https://download.se.com/files?p_Doc_Ref=GDE25175&p_File_Name=GDE25175-07.pdf&p_enDocType=Instruction+sheet); [AccuSine PCS brochure](https://download.se.com/files?p_Doc_Ref=DMEED108005EN_01&p_enDocType=Brochure).
- [T1] TNERC Suo-motu T.O. No. 7 of 2026, §3.1.1.2 (harmonics) and §3.1.1.6 (PF), [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf).
- [T3] TNERC, Amendment to the Tamil Nadu Electricity Supply Code, regulation 4(1)(iv) "Current Harmonic control", notified 15 Sep 2022, TN Government Gazette No. 38, 21 Sep 2022, pp. 270–271: [TNERC PDF](https://www.tnerc.tn.gov.in/Regulation/files/Reg-230920220628Eng.pdf).
- [T2] TNPDCL HT bill, Aug 2025, with a Harmonics Compensation Charges line, [PRIST PDF](https://www.prist.ac.in/wp-content/uploads/2025/09/BillFor8-2025.pdf).
