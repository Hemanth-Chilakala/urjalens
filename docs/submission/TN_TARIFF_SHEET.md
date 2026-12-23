# Tamil Nadu tariff sheet: TNERC HT Tariff I (T.O. 7 of 2026 / T.O. 6 of 2025), as used by UrjaLens

One page for the code and the documents. The live preset in `urjalens/engine/urjalens/config.py` (returned by `GET /api/plant` → `tariff`) models the TNERC tariff for **High Tension Tariff I** (industries and factories). In the API its provenance is **assumption**, because it is configuration for a **simulated** plant, not a reading from a real bill.

**Primary source for FY2026-27 HT Tariff I rates and provisions:** TNERC **Suo-motu Order No. 7 of 2026**, dated 07 Dec 2026 (effective from 01 Jul 2026), TNPDCL copy: [TO122026.pdf](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf) (pages 21–26). Prior order for FY2025-26 and open-access charges (§2.4.2): **T.O. No. 6 of 2025**, dated 30 Jun 2025, TNPDCL copy: [TO62025.pdf](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf). Paragraph numbers are the orders' own.

Status key: **Sourced** = matches the order (paragraph given). **Bill** = seen on a published TNPDCL HT bill. **Press** = reported, not ordered. **Not modelled** = real, outside the model.

## 1. Elements

| # | Element | Value | Source | Status | In the model |
|---|---|---|---|---|---|
| 1 | Tariff category | **HT Tariff I**: industries, factories, IT services. The CSS table calls it "HT IA: HT-Industry" | Sourced: T.O. 7 of 2026 §3.1.2, §3.1.2.1; T.O. 6 of 2025 §2.4.2 | Sourced | `tariff.name` (kept as `TNERC HT Tariff I (T.O. 6 of 2025)` for API stability) |
| 2 | Billing unit | Energy charge in paise per **kWh** (not kVAh) | Sourced: T.O. 7 of 2026 §3.1.2 | Sourced | `tariff.billing_unit` |
| 3 | Energy charge | **750 paise/kWh (₹7.50)**, FY2025-26 and FY2026-27 | Sourced: T.O. 7 of 2026 §3.1.2 (p. 26); T.O. 6 of 2025 §3.1.2 | Sourced | `tariff.energy_rs_per_unit` |
| 4 | Demand charge | **₹608/kVA/month**, FY2025-26 and FY2026-27 | Sourced: T.O. 7 of 2026 §3.1.2 (p. 26); T.O. 6 of 2025 §3.1.2 | Sourced | `tariff.demand_rs_per_kva_month` |
| 5 | Billable demand | Higher of the kVA recorded in the month and **90% of contracted demand** | Sourced: T.O. 7 of 2026 §3.1.1.7 (p. 24) | Sourced | `tariff.demand_floor_share` = 0.90 |
| 6 | Floor for the simulated plant | 1,710 kVA (90% × 1,900 kVA) | Arithmetic on row 5 | Plant-specific | `tariff.demand_floor_kva` |
| 7 | MD integration period | **15 minutes** | Sourced: T.O. 7 of 2026 §3.1.1.8 (p. 24) | Sourced | `tariff.md_interval_min` |
| 8 | Peak hours | **+25% on energy charges, 06:00–10:00 and 18:00–22:00**, stated for FY2022-23 to FY2026-27 | Sourced: T.O. 7 of 2026 §3.1.1.9 (p. 24) | Sourced | `tariff.bands[band=peak]` ×1.25 |
| 9 | Night rebate | **−5% on energy charges, 22:00–05:00** | Sourced: T.O. 7 of 2026 §3.1.1.10 (p. 24) | Sourced | `tariff.bands[band=night]` ×0.95 |
| 10 | Normal hours | 05:00–06:00 and 10:00–18:00 at ×1.00 | Follows from §3.1.1.9–3.1.1.10 | Sourced | `tariff.bands[band=normal]` |
| 11 | Solar-hour rebate | None in the HT general provisions | Sourced: §3.1.1 read in full (no such band) | Sourced | No band |
| 12 | Low-PF compensation | Applies when the **average PF is below 0.90**, on the **whole deficit from 0.90**, per 0.01: **1%** of current consumption charges for 0.85 to below 0.90; **1.5%** for 0.75 to below 0.85; **2%** below 0.75. Examples: PF 0.88 → 2%; 0.85 → 5%; 0.84 → 9%; 0.80 → 15%; 0.74 → 32%. The jump at 0.85 (5% to 7.5%) is real. | Sourced: T.O. 7 of 2026 §3.1.1.6 (p. 23); a published HT bill shows the line "Compensation Charges for low PF" | Sourced | `tariff.pf_penalty_below` = 0.90 with the three tiers (implemented; VALIDATION §11). The model's base is the energy charge, interpreted as the "current consumption charges"; confirm on a bill which lines TNPDCL counts. |
| 13 | PF incentive | None (the order gives only compensation charges) | Sourced: T.O. 7 of 2026 §3.1.1.6 | Sourced | None |
| 14 | Harmonics | CEA connectivity standards (2019 amendment) mandate **IEEE 519-2014**; TNERC amended the TN Electricity Supply Code with harmonic limits, measurement methods, meter standards and measures for non-compliance, to be followed statutorily. TNPDCL HT bills carry a "Harmonics Compensation Charges" line. | Sourced: T.O. 7 of 2026 §3.1.1.2 (pp. 21–22); Bill line 16 | Sourced; Bill | Not modelled. THD is measured at commissioning (M1) against IEEE 519 at the point of common coupling; APFC and filters are budgeted as compliance items. |
| 15 | Green Energy Consumption certificate | On request, energy billed at **110% of the category tariff** (procedure of M.P. 11 of 2023). On the energy charge that is about +₹0.75/kWh, or about ₹1,100 per t CO₂ at 0.675 t/MWh (row 27). It counts for market-based Scope 2, not for CBAM on iron and steel. Confirm whether the 110% also applies to the demand charge. | Sourced: T.O. 7 of 2026 §3.1.1.12 (p. 24) | Sourced | Not modelled; an owner option on the Decarbonise page (engine package) |
| 16 | Electricity tax | Levied **in addition** to the tariff under GoTN orders; the rate and the order reference are printed on the bill. A published Aug 2025 HT bill shows E-Tax at 5%. | Sourced: T.O. 7 of 2026 §3.1.1.13 (p. 25; was §3.1.1.14 in T.O. 6 of 2025); Bill line 18 | Sourced | **Not modelled.** Bill totals and percentages exclude it. |
| 17 | Annual revision (FY2026-27) | T.O. 6 of 2025 §3.1.1.13 provided an inflation-linked revision from 1 Jul 2026. **T.O. No. 7 of 2026 (07 Dec 2026, effective 01 Jul 2026)** kept HT Tariff I at ₹608/kVA-month and 750 paise/kWh, following GoTN's no-increase announcement (The Hindu, 25 Jun 2026). | Sourced: T.O. 7 of 2026 pp. 1, 26; Press | Sourced | The model uses ₹7.50/kWh and ₹608/kVA-month. **Confirm the billed rate on the plant's own bill.** |
| 18 | Excess-demand levy | The bill has a "Levy for exceeding con. demand" line. Its rate is not in the order pages read. | Bill line 14 | Bill; rate to confirm | Not priced as a rate; the MD finding prices a repeat spike as a risk, and the scheduler keeps each slot under the contract demand |
| 19 | Other bill items | Low-PF surcharge detail, self-generation tax on DG units, LT charges for separately metered quarters (§3.1.1.4) | Bill; §3.1.1.4 | Bill | Not modelled; they do not change with the UrjaLens measures, but they change the bill total |
| 20 | Wheeling / network charge (open access) | **HT ₹1.04/kWh** (FY2025-26) | Sourced: §2.4.2 | Sourced | Open-access screening (engine package) |
| 21 | Cross-subsidy surcharge (open access) | **HT IA ₹1.99/kWh** (FY2025-26), capped at 20% of tariff | Sourced: §2.4.2 | Sourced | Open-access screening |
| 22 | Additional surcharge (open access) | **₹0.63/kWh, Oct 2026–Mar 2027** (TNERC order reported by the Times of India; generators plan a review petition). Under the Green Energy Open Access Rules 2022 it **may not apply to GEOA consumers who pay fixed charges**; confirm how TNPDCL applies it. | Press; Ministry of Power answer (Lok Sabha AU2601) | Press; confirm | Shown as a case, not assumed |
| 23 | Open-access result | The screening output is the **break-even generator tariff**: grid daytime avoided rate − ₹1.04 − ₹1.99, before transmission charges and losses, shown with and without the additional surcharge. Group captive is the usual TN route because it avoids CSS (confirm). | Rows 20–22 | Method | On the twin (modelled): avoided grid rate ₹7.717/kWh (load-weighted), **break-even generator tariff ₹4.69/kWh**, ₹4.06 if the additional surcharge applies; 26,71,042 kWh/yr covered (22,99,335 after a 350 kWp rooftop). VALIDATION §9 |
| 24 | Rooftop solar network charge | The Madras High Court (Mar 2025) set aside TNPDCL's network-charge demands on captive rooftop solar not linked to the grid (₹0.83, later ₹1.04/unit for HT). **Confirm appeal status.** | Press (ET EnergyWorld, 30 Mar 2025) | Press | No network charge on self-consumed rooftop solar |
| 25 | Proposed peak hours | TNERC and TNPDCL are reported to be considering **06:00–08:00 and 17:00–24:00** instead of 06–10 and 18–22. That would also move 22:00–24:00 out of the night rebate. **Proposed, not ordered.** | Press (The Hindu, 28 Nov 2026) | Press | Bands are configuration. The live preset is unchanged; the proposal is a named scheduler scenario. Its effect (modelled): the next-day plan saves **₹1,234/day** instead of ₹1,088; the annual model gives ₹45.33 lakh/yr instead of ₹44.74 lakh (VALIDATION §5–6). |
| 26 | 15% MSME peak rate | The Nov 2022 cut of the peak charge from 25% to 15% applied to **LT-IIIB**, not HT | Press (Times of India, Nov 2022) | Press | `Uncertainty.peak_multiplier` low end 1.15 is a **policy scenario**, not a current HT rate |
| 27 | Grid emission factor (beside the tariff) | **0.675 t CO₂/MWh**, weighted average, FY2025-26 | Primary: [CEA CO₂ Baseline Database v22.0, Table S](https://cea.nic.in/api/cdm-report-version/view-pdf/en/82) | Sourced | `carbon.grid_ef_t_per_mwh` |

### Low-PF compensation, worked

Compensation = (0.90 − PF) / 0.01 × band rate × current consumption charges, using the band the PF falls in (§3.1.1.6).

| Monthly average PF | Points below 0.90 | Band rate | Compensation |
|---|---|---|---|
| 0.90 or above | 0 | – | 0 |
| 0.88 | 2 | 1% | 2% |
| 0.85 | 5 | 1% | 5% |
| 0.84 | 6 | 1.5% | 9% |
| 0.809 (the Korean counterfactual; 0.8092 unrounded) | 9.08 | 1.5% | 13.62% |
| 0.80 | 10 | 1.5% | 15% |
| 0.74 | 16 | 2% | 32% |

## 2. What the tariff does to the savings

Figures in this table come from the frozen evidence pack (demo clock 28 Nov 2026 20:05 IST, data revision `rc5ebbfe8bff09a4`) and `docs/VALIDATION.md`. All are modelled on the simulated plant.

| Effect | On the Round-1 illustrative tariff | On HT Tariff I | Where in the evidence |
|---|---|---|---|
| Power-factor (APFC) tuning | Priced (kVAh billing) | ₹0 while the monthly PF stays ≥ 0.90 (§3.1.1.6) | `impact.json` → `round1.measures`, `tn.measures` |
| Demand reduction | Saves on recorded MD | Saves nothing while MD stays below the 90% floor (§3.1.1.7); billable kVA stays 1,710 | `impact.json` → `tn.baseline.billable_kva` |
| Contract-demand right-sizing (owner lever) | Not applicable (no floor) | Lowering the contract demand lowers the floor: saving = (1,710 − max(MD, 0.9 × new CD)) × ₹608 × 12. On the twin's complete months (Aug–Oct 2026, MD 1,670 / 1,687 / 1,619 kVA): CD 1,850 kVA → ₹2.63 lakh/yr; **1,800 kVA → ₹3.73 lakh/yr**; 1,750 kVA → ₹3.75 lakh/yr (VALIDATION §8). November's scripted 1,824.5 kVA block would put 1,800 and 1,750 kVA at risk. The risk is the excess-demand levy (row 18) if MD then exceeds the new CD. Wait for 3 months of MD well under the new floor, and **check the TN Supply Code procedure for reducing contract demand**. An option, not in the headline total. | `actions_24h.json` (other-day MD); decision R2-D9 |
| ToD heat scheduling | Priced on one evening peak (legacy ₹23.78 lakh/yr) | Both TN peaks fall inside the 06–22 shift: ₹1,088/day = 580 kWh × ₹7.50 × 25% on the next-day plan; ₹3.62 lakh/yr in the annual model (₹3,26,250 + ₹35,775 cooling interaction) | `VALIDATION.md` §5–6 |
| A recorded 15-min demand spike | Priced as a saving | A risk if repeated, priced above max(other days' MD, the floor) | `actions_24h.json`, first card |
| Night melting | Not modelled | The ×0.95 rebate exists (§3.1.1.10); documented as an option, not built | `VALIDATION.md` §5 |
| Proposed peak hours (row 25) | Not applicable | Scenario only: ₹1,234/day next-day plan; ₹45.33 lakh/yr annual model | `VALIDATION.md` §5–6 |

## 3. Round-1 illustrative tariff (kept only for reproducibility)

`ROUND1_TARIFF` in `config.py`: kVAh billing at ₹7.50/kVAh; solar 09:00–17:00 ×0.90; peak 18:00–22:00 ×1.20; ₹600/kVA/month on recorded MD; no floor; grid factor 0.72 t/MWh. Used only by `annual.round1_results` so a test can reproduce the Round-1 headline exactly. It is not a Tamil Nadu tariff.

## 4. Confirmation checklist for a pilot plant

- [ ] Copy the last 3 (better 12) HT bills; check the category (HT Tariff I), energy rate, demand rate, contract demand and the billed kVA for each month.
- [ ] Check the **billed rate** against rows 3–4: has a FY2026-27 revision (row 17) been applied?
- [ ] Check the ToD split printed on the bill (peak, normal, night kWh) against rows 8–10.
- [ ] Check the low-PF compensation line against row 12, and which charges it is computed on.
- [ ] Check the harmonics compensation line (row 14), the electricity-tax rate (row 16) and any excess-demand levy (row 18).
- [ ] Record the tariff order cited on the bill. Check TNERC for any order after T.O. No. 7 of 2026 (and whether the proposed peak hours, row 25, have been ordered).
- [ ] If contract-demand right-sizing is considered: 12 months of MD, the TN Supply Code procedure and notice period for reducing demand, and the excess-demand levy rate.
- [ ] If green supply is considered: the green-certificate procedure (row 15), and for open access the current wheeling, CSS and additional surcharge (rows 20–22).
- [ ] Update `config.py` if any row differs, re-run `scripts/validation_report.py`, and update the documents.

## Sources

Content paraphrased; no passage of more than 30 words is quoted. Full list with what each source confirms: [`SOURCES_R2.md`](SOURCES_R2.md).

- TNERC, Suo-motu T.O. No. 7 of 2026, 07 Dec 2026 (effective 01 Jul 2026; §2.4.1, §3.1.1.2, §3.1.1.6–3.1.1.10, §3.1.1.12–3.1.1.13, §3.1.2): [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf).
- TNERC, T.O. No. 6 of 2025, 30 Jun 2025 (§2.4.2 open-access charges, §3.1.1.2, §3.1.1.6–3.1.1.10, §3.1.1.12–3.1.1.14, §3.1.2): [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf).
- TNPDCL HT bill, Aug 2025 (lines 14 excess-demand levy, 15 low-PF compensation, 16 harmonics compensation, 18 electricity tax; peak and night consumption): [PRIST PDF](https://www.prist.ac.in/wp-content/uploads/2025/09/BillFor8-2025.pdf).
- No TN tariff increase in 2026: [The Hindu, 25 Jun 2026](https://www.thehindu.com/news/cities/Coimbatore/tamil-nadu-industries-welcome-announcement-that-there-will-be-no-increase-of-electricity-tariff-in-2026/article71146632.ece).
- Proposed peak hours 06–08 and 17–24: [The Hindu, 28 Nov 2026](https://www.thehindu.com/news/cities/Coimbatore/msmes-concerned-over-proposed-changes-to-peak-hours-for-electricity-consumption/article71755079.ece).
- Additional surcharge ₹0.63 (Oct 2026–Mar 2027): [Times of India](https://timesofindia.indiatimes.com/city/chennai/tnpdcl-gets-nod-to-recover-rs-459-crore-surcharge-from-industries-for-third-party-power-purchases/articleshow/136221534.cms).
- GEOA Rules 2022, additional surcharge and fixed charges: [Lok Sabha AU2601](https://sansad.in/getFile/loksabhaquestions/annex/183/AU2601_L5NEz5.pdf?source=pqals).
- Madras HC on rooftop solar network charges: [ET EnergyWorld, 30 Mar 2025](https://energy.economictimes.indiatimes.com/news/renewable/madras-hc-axes-a-levy-on-solar-power/119748984).
- 15% peak rate for LT-IIIB: [Times of India, Nov 2022](https://timesofindia.indiatimes.com/city/chennai/tamil-nadu-power-tariff-cut-for-micro-small-medium-industries/articleshow/95412596.cms).
- Grid factor: [CEA CO₂ Baseline Database v22.0 user guide, Table S](https://cea.nic.in/api/cdm-report-version/view-pdf/en/82).
- Review findings addressed: `reviews/r2_kiro.md` R2K06, R2K07, R2K08, R2K10, R2K20, R2K21; `reviews/r2_astra.md` R2A09.
