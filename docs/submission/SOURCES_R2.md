# UrjaLens: round-2 source checks

Checks for work package H3 (hardware, tariff, pilot documents). UrjaLens runs on a **simulated** Coimbatore foundry; none of these sources is about a real UrjaLens plant. Content from every source is paraphrased (no quotation longer than 30 words) for compliance with licensing restrictions.

**Retrieval date:** the checks ran on **29 Nov 2026** (the work brief named 28 Nov 2026; every row below was fetched or re-read on 29 Nov). Rows marked "as read by the reviewer" were checked by the round-2 domain reviewer on 28 Nov (`reviews/r2_kiro.md`, K-numbers) and re-read here where stated.

**Kind:** *primary* = the issuing body's own document or page (or a verbatim copy of it hosted by a distributor); *secondary* = press, law firm, NGO or other third party.

Local copies of the downloaded files and their text extracts are in `SE/.vmwork/refs/` (outside the package).

---

## 1. Schneider Electric India price list and Panel Server rules

| # | Source | What it confirms | Kind |
|---|---|---|---|
| S1 | [Schneider Electric India, PMS & Metering Products price list, w.e.f. 15 Jan 2026](https://indersonsindia.com/wp-content/uploads/2026/01/Schneider-PMS_Metering-Products_Pricelist-JAN-2026.pdf) (hosted by the distributor Indersons India; 36 pages; downloaded and text-searched) | MRP in ₹, all as expected: EasyLogic PM2230 **METSEPM2230D ₹40,550** (PDF page 13; Cl 0.5S, 31st harmonic, RS-485); PowerTag Energy Rope 2000 A **A9MEM1593 ₹71,558**, Rope 600 A **A9MEM1591 ₹63,853** and PowerTag Energy F160 **A9MEM1580 ₹32,616** (PDF page 21, PowerTag table); Panel Server Universal **PAS600 and PAS600L share one row at ₹47,982** (PDF page 28). Also listed: Panel Server Entry PAS400 ₹29,078; Panel Server Advanced PAS800/PAS800L ₹87,234; Rope 200 A A9MEM1590 ₹61,111; Rope 800 A (R1000) A9MEM1592 ₹68,255. The list's terms say the invoice is MRP less the applicable discount plus GST, and that the invoice must **not exceed MRP**; prices are those on the date of dispatch. | Primary (Schneider document, distributor-hosted) |
| S2 | [Schneider Electric India FAQ000240506](https://www.se.com/in/en/faqs/FAQ000240506/) (last modified 16 Jun 2026) | A PAS600 and its wireless devices must be mounted at most **3 m** apart to avoid wireless disturbance; the FAQ cites the PowerTag system design guide DOCA0194EN-00. | Primary |
| S3 | [PAS600 product page, Schneider India](https://www.se.com/in/en/product/PAS600/ecostruxure-panel-server-universal-wireless-concentrator-modbus-gateway-110277-vac-dc/) | PAS600 is a compact concentrator for wireless IoT devices and Modbus devices, configured through embedded web pages, passing energy data to local SCADA or cloud. | Primary |
| S4 | [Schneider FAQ000247732](https://www.se.com/es/es/faqs/FAQ000247732/) | PAS600 and PAS800 can each supervise up to 64 devices. | Primary |
| S5 | [Schneider Community, Panel Server wireless support](https://community.se.com/t5/Gateways-and-Energy-Servers/Panel-Server-wireless-devices-support/td-p/431837) | The Entry model (PAS400) handles only IEEE 802.15.4 wireless products (no Modbus RS-485 meter). So PAS400 might serve a PowerTag-only panel group; not used in the kits; confirm on the datasheet. | Secondary (vendor community forum) |
| S6 | [EcoStruxure Energy Hub IT and Security Guide](https://download.se.com/files?p_Doc_Ref=EEH_IT_Security_Guide&p_enDocType=Brochure); [FAQ000279792, adding PowerTags to Energy Hub via PAS800](https://www.se.com/be/en/faqs/FAQ000279792/) | Energy Hub is Schneider's cloud energy-management service for buildings; Panel Server data (shown for PAS800) publishes to it when the cloud connection is on. Whether a PAS600 publishes to Energy Hub was not confirmed. | Primary |

**Result:** no price differs from the brief. PAS600L is priced the same as PAS600.

## 2. EU CBAM default values (India)

| # | Source | What it confirms | Kind |
|---|---|---|---|
| C1 | [European Commission (TAXUD), "Default values definitive period" Excel, corrected act, file "DV correcting act_final update_06.08.xlsx"](https://taxation-customs.ec.europa.eu/document/download/1c05d211-80cb-4aaa-8ef0-e08005a95d7e_en?filename=DV%20correcting%20act_final%20update_06.08.xlsx), linked from [CBAM legislation and guidance](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en) | Version 2 of the file (based on Implementing Regulation (EU) 2026/1740 of 20 Jul 2026, correcting (EU) 2025/2621). Sheet "India", t CO₂e per tonne of good, direct = total (indirect N/A): **7307 11 (non-malleable cast-iron fittings, covers 7307 11 10 and 7307 11 90) = 3.859**; **7307 19 10 (cast-iron fittings other than non-malleable) = 3.859**; 7307 19 90 (cast steel fittings) = 4.320; **7201 pig iron = 2.530**. Annex IV sheet (highest default value, any country): 7307 11 and 7307 19 10 = 7.890. The file states it is informational; the legally binding values are in 2026/1740. These are the base default values: the 10% mark-up for 2026 is applied on top in the certificate calculation (Annex I of the correcting regulation, C4), so 3.859 is the base and 4.245 the 2026 total. | Primary (Commission file; not legally binding) |
| C2 | [GOV.UK, iron and steel CBAM default values](https://www.gov.uk/government/publications/check-the-default-values-for-the-carbon-border-adjustment-mechanism-cbam/iron-and-steel-default-values) | UK values (origin-agnostic, UK CBAM from 1 Jan 2027): 7307 11 10 = 3.785; **7307 11 90 = 3.649**; **7307 19 10 = 3.571**; 7307 19 90 = 4.182 t CO₂e/t. No longer needed as the EU stand-in, kept for the UK route. | Primary (UK government) |
| C3 | [O'Melveny, Jan 2026](https://www.omm.com/insights/alerts-publications/how-the-eu-s-new-default-emissions-values-under-cbam-impact-us-exporters-what-you-need-to-know-for-2026/); [SCS Global Services](https://www.scsglobalservices.com/blog/what-eu-importers-and-non-eu-manufacturers-need-to-understand-about-cbam-verification) | Default values carry a mark-up of 10% in 2026, 20% in 2027 and 30% from 2028, applied on top of the base values in C1 (confirmed against the correcting regulation, C4). The O'Melveny page may show a browser verification step. | Secondary |
| C4 | [EUR-Lex, Implementing Regulation (EU) 2026/1740, correcting 2025/2621 (Annex I)](https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=OJ%3AL_202601740); [original 2025/2621](https://eur-lex.europa.eu/eli/reg_impl/2025/2621/oj/eng) | The legally binding default values; Annex I gives the base values, with the yearly mark-up applied in the certificate calculation. EUR-Lex may show a browser verification step to scripted requests. | Primary |

**Result:** the EU default for India **was found** (C1, Commission file): 3.859 t CO₂e/t for both CN 7307 19 10 (SG500-7) and 7307 11 90 (FG260), against the UK's 3.571 and 3.649. The CN classification of SG-iron fittings still needs a customs broker.

## 3. Grid emission factor

| # | Source | What it confirms | Kind |
|---|---|---|---|
| G1 | [CEA, CO₂ Baseline Database for the Indian Power Sector, user guide Version 22.0 (Aug 2026)](https://cea.nic.in/api/cdm-report-version/view-pdf/en/82) (downloaded, 35 pages) | **Table S** (FY2025-26, adjusted for cross-border trade): weighted average **0.675 t CO₂/MWh**; simple OM 0.963; BM 0.446; CM 0.705. The guide also notes the weighted average fell from 0.774 (FY2013-14) to 0.675 (FY2025-26). "(verify)" can be removed. | Primary |

## 4. Tamil Nadu tariff (for `TN_TARIFF_SHEET.md`)

| # | Source | What it confirms | Kind |
|---|---|---|---|
| T1 | [TNERC Tariff Order T.O. No. 6 of 2025 (30 Jun 2025), TNPDCL copy](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf), pages 19–24 re-read from the text extract | §2.4.2: HT wheeling/network charge ₹1.04/kWh; CSS for HT IA (HT-Industry) ₹1.99/kWh, capped at 20% of tariff (FY2025-26, from T.O. 7 of 2022). §3.1.1.2: CEA connectivity standards (2019 amendment) mandate IEEE 519-2014; TNERC amended the TN Electricity Supply Code with harmonic limits, measurement, meters and non-compliance measures. §3.1.1.6: PF compensation below 0.90 at 1% / 1.5% / 2% of current consumption charges per 0.01 from 0.90 (bands 0.85–<0.90, 0.75–<0.85, <0.75). §3.1.1.7: billable demand is the higher of recorded kVA and 90% of contracted demand. §3.1.1.8: 15-minute MD integration. §3.1.1.9: 25% extra on energy charges in 06–10 and 18–22, FY2022-23 to FY2026-27. §3.1.1.10: 5% reduction for 22:00–05:00. §3.1.1.12: Green Energy Consumption certificate at 110% of the category tariff (procedure of M.P. 11 of 2023). §3.1.1.13: next-year tariff = prevailing × CPI change (April on April) or 6%, whichever is lower, from 1 July. §3.1.1.14: electricity tax levied in addition, rate printed on the bill. §3.1.2: High Tension Tariff I, ₹608/kVA/month and 750 paise/kWh for FY2025-26; FY2026-27 inflation adjustment from 1 Jul 2026. | Primary |
| T2 | [TNPDCL HT bill, Aug 2025 (published by PRIST)](https://www.prist.ac.in/wp-content/uploads/2025/09/BillFor8-2025.pdf) (re-read) | Bill lines include peak-hour and night-hour (5% rebate) consumption, "Levy for exceeding con. demand", "Compensation Charges for low PF", "Harmonics Compensation Charges", and Electricity Tax (E-Tax shown at 5%). A real third-party bill, not an UrjaLens plant. | Primary (utility bill) |
| T3 | [The Hindu, 25 Jun 2026](https://www.thehindu.com/news/cities/Coimbatore/tamil-nadu-industries-welcome-announcement-that-there-will-be-no-increase-of-electricity-tariff-in-2026/article71146632.ece) | The TN Energy Minister announced no tariff increase this year; HT rates quoted as ₹608 demand and ₹7.50/unit. | Secondary |
| T4 | [The Hindu, 28 Nov 2026](https://www.thehindu.com/news/cities/Coimbatore/msmes-concerned-over-proposed-changes-to-peak-hours-for-electricity-consumption/article71755079.ece) | TNERC and TNPDCL are reported to be considering peak hours of 06–08 and 17–24 instead of 06–10 and 18–22; MSME associations object. A proposal, not an order. | Secondary |
| T5 | [Times of India, TNPDCL additional surcharge](https://timesofindia.indiatimes.com/city/chennai/tnpdcl-gets-nod-to-recover-rs-459-crore-surcharge-from-industries-for-third-party-power-purchases/articleshow/136221534.cms) | TNERC fixed an additional surcharge of ₹1.12/unit (Oct 2025–Mar 2026) and ₹0.63/unit (Oct 2026–Mar 2027) on power bought from third parties; generators' association plans a review petition. | Secondary |
| T6 | [Lok Sabha unstarred question AU2601 (Ministry of Power answer)](https://sansad.in/getFile/loksabhaquestions/annex/183/AU2601_L5NEz5.pdf?source=pqals) (re-read) | Summary of the Green Energy Open Access Rules 2022: additional surcharge does not apply to GEOA consumers who pay fixed charges. How TNPDCL applies its surcharge to green OA is not stated: confirm. | Primary (Government answer) |
| T7 | [ET EnergyWorld, 30 Mar 2025](https://energy.economictimes.indiatimes.com/news/renewable/madras-hc-axes-a-levy-on-solar-power/119748984) | The Madras High Court set aside TNPDCL's network-charge demands on captive rooftop solar not linked to the grid (charges had been ₹0.83, later ₹1.04/unit for HT). Appeal status not found. | Secondary |
| T8 | [Times of India, Nov 2022](https://timesofindia.indiatimes.com/city/chennai/tamil-nadu-power-tariff-cut-for-micro-small-medium-industries/articleshow/95412596.cms) | The cut of the peak-hour charge from 25% to 15% was for the LT-IIIB category, not HT. | Secondary |

## 5. Subsidies and MSME status

| # | Source | What it confirms | Kind |
|---|---|---|---|
| F1 | [Tamil Nadu MSME scheme compendium, PEACE, p.56](https://msmeonline.tn.gov.in/images/TN_Schemes_Booklet_Draft_09072022_v10.pdf) (file is marked "Draft", 2022) | PEACE: energy audit subsidy 75% of cost up to ₹1 lakh (first audit, or 3 years after the previous one); implementation subsidy **50% of eligible components up to ₹10 lakh**, for a manufacturing MSME that did an audit, implemented it and saved **at least 10%** of energy against the **last 12 months' average**; apply within one year of the audit. | Primary (state government; draft booklet) |
| F2 | [TN single-window portal, MSME incentives](https://tnswp.com/DIGIGOV/TN-pages/msme-tnswp.jsp?pagedisp=static) | Same terms as F1, plus: audits by BEE-empanelled firms; implementation claims online to the DIC no earlier than three months after implementation; only investments made after the audit count; SEC saving reckoned on a twelve-month basis; units that took a similar subsidy elsewhere are excluded. | Primary (state government) |
| F3 | [BEE, ADEETIE scheme page](https://www.beeindia.gov.in/show_content.php?lang=1&level=1&lid=384&ls_id=234) | Interest subvention 5% (micro and small) or 3% (medium), with a minimum net borrowing rate of 2%; Udyam-registered MSMEs in 60 clusters across 14 sectors including **foundry**; loans ₹10 lakh–₹15 crore; up to 75% of project cost as debt qualifies; projects must achieve and sustain at least 10% energy savings; FY2025-26 to FY2027-28; IGEA/DPR cost reimbursed up to ₹75,000 (micro/small). The page does not list the clusters. | Primary |
| F4 | [SAMEEEKSHA newsletter, Mar 2026 (TERI, technical support to BEE for ADEETIE)](https://sameeeksha.org/newsletter/SAMEEEKSH_March_Issue_2026.pdf) | Table of ADEETIE target clusters: foundry = Batala-Jalandhar-Ludhiana, Belgaum, **Coimbatore**, Howrah, Rajkot. The ADEETIE portal (adeetie.beeindia.gov.in) failed TLS validation from this laptop, so the official cluster list was not read: confirm with BEE. | Secondary |
| F5 | [PIB factsheet](https://www.pib.gov.in/FactsheetDetails.aspx?ModuleId=16&NoteId=151082&id=151082&lang=2&reg=48) | From 1 Apr 2025 a small enterprise has investment up to ₹25 crore and turnover up to ₹100 crore. | Primary |

## 6. WhatsApp (for the LOI and bot documents)

| # | Source | What it confirms | Kind |
|---|---|---|---|
| W1 | [Meta, getting opt-in (updated 16 Jun 2026)](https://developers.facebook.com/docs/whatsapp/overview/getting-opt-in) | A business may message a person only after that person gave their number and opted in to messages from that named business; the opt-in must state the business name; paper or in-person opt-in is allowed; opt-out must be honoured. | Primary |
| W2 | [Meta, WhatsApp pricing (updated 18 Nov 2026)](https://developers.facebook.com/docs/whatsapp/pricing) | From 1 Oct 2026 each business phone number gets 1,000 free service messages per month (no roll-over); Meta charges from the 1,001st. Messages from users are free; templates are charged per delivered message by category and market. | Primary |
| W3 | [PIB, DPDP Rules 2025 notified (Nov 2025)](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf) | The Digital Personal Data Protection Rules, 2025 were notified on 14 Nov 2025, operationalising the DPDP Act, 2023 (used for the consent clause in the LOI). | Primary |

## 7. Not re-checked here

- The TN Electricity Supply Code procedure for **reducing contract demand** (notice period, minimum period between changes). Not retrieved; the documents say "check the Supply Code procedure".
- The excess-demand levy rate (the bill line exists; the rate is not in the tariff-order pages read).
- DOCA0194EN (PowerTag system design guide) itself; the 3 m rule is taken from S2.
