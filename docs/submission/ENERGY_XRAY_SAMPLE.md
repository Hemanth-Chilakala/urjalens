# UrjaLens Energy X-Ray: what it delivers, and a sample findings page

**Status:** a proposed first offer. No Energy X-Ray has been delivered to any plant. The sample page in §5 uses the **simulated** Coimbatore foundry of the prototype; every number on it comes from the saved evidence files and is simulated. The "Try simulated example" button in the app loads a different made-up meter file, so its figures are not the same as these. The price of ₹25,000 is an assumption in the UrjaLens plan.

## 1. What it is

A two-to-three-week desk study that needs **no hardware**. UrjaLens replays the plant's own **TNPDCL load-survey file** (the HT tariff meter, M0, the bill boundary) together with a **heat log** kept by the supervisor, and returns one page of findings priced on TNERC HT Tariff I (`TN_TARIFF_SHEET.md`). It ends with a decision: stop, or add furnace and feeder metering (Starter or Full kit, `HARDWARE_BOM_AND_INSTALLATION.md`). Stopping after the study is a real option: the plant keeps the report and its data.

### What the paid study adds to the free browser tool

The **Energy X-Ray** page in the app is free. It reads a 15- or 30-minute meter file in the browser and runs the same checks as findings 1 to 7 below, from whatever the owner types in. The ₹25,000 study adds the work around those checks:

- **Getting the right file.** We ask for the load-survey export of the HT meter, with the owner's authorisation, and the bills for the same months. If the plant cannot get the file, we check access with the plant and its electrical integrator, then quote for logging from the day meters go in. A meter installed now cannot recreate past months.
- **Checking the data** for gaps, clock errors and block alignment before any finding is priced.
- **A site visit**: the bill lines the file cannot show, the single-line diagram, the shift calendar and a heat-log briefing for the supervisor.
- **Matching the heat log** to the load, so energy per tonne is real rather than typed in.
- **A review meeting with the owner** and a written metering decision (table below), from a person who answers for it.

## 2. Inputs

| Input | Detail | From |
|---|---|---|
| TNPDCL load-survey file | 15- or 30-minute kWh, kVAh and kvarh blocks for 1–3 months (12 months if a TN subsidy baseline or contract-demand decision is wanted) | TNPDCL, or the plant's own meter download, with the owner's written authorisation (LOI clause 2) |
| HT bills | The same months: billed kWh, peak and night kWh, billed kVA, PF compensation, harmonics compensation, electricity tax | Plant accounts |
| Heat log | At least 2 weeks: heat number, grade, charge or tapped weight, and the tap time if available | Supervisor, on paper or by WhatsApp (`H 7 SG 1450`) |
| Plant calendar | Shift times, Sundays and holidays, shutdown days | Owner |
| Contract demand and tariff category | From the bill | Bill |

The file goes through the offline replay path (`realdata.load_survey`), which keeps the 15/30-minute blocks as their own frame; it does not pass through the one-minute ingest.

## 3. What it delivers from these inputs only

| # | Finding | Method | What the owner gets |
|---|---|---|---|
| 1 | **Tariff exposure by ToD band** | Sum kWh in peak (06–10, 18–22, ×1.25), normal and night (22–05, ×0.95) blocks (§3.1.1.9–3.1.1.10) | kWh and ₹ per band per month; the peak premium paid (25% of the energy charge on peak kWh); the share of energy in peak hours |
| 2 | **MD against the 90% floor** | Monthly maximum 15-minute kVA against 0.9 × contract demand (§3.1.1.7–3.1.1.8) | Months billed on the floor rather than on recorded MD; the headroom; the time and date of each month's maximum block |
| 3 | **Contract-demand right-sizing check** | Saving = (current floor − max(MD, 0.9 × candidate CD)) × ₹608 × 12, and the number of blocks that would exceed the candidate CD | A candidate contract demand with its saving and exceedance risk; a note that the TN Supply Code procedure for reducing demand must be checked |
| 4 | **PF and its compensation tier** | Monthly kWh ÷ kVAh, mapped to the 1% / 1.5% / 2% bands below 0.90 (§3.1.1.6) | PF per month, the tier it falls in, the compensation it costs, and how close it is to the next tier |
| 5 | **Night and Sunday base load** | Median kW in non-production blocks (outside shift hours, Sundays, holidays) from the calendar | Base load in kW and kWh per year, priced at the night and normal rates; the hours it runs |
| 6 | **Bill reconciliation** | File totals against the billed kWh, peak and night kWh and billed kVA | Matches and differences, each explained or flagged for TNPDCL |
| 7 | **Heats per day against load** | Daily kWh against logged heats and tonnes per day; site kWh per heat and per tonne | A site-level energy-per-tonne trend, days out of pattern, and the share of daily energy that does not scale with heats |

## 4. What it cannot do without sub-metering

| Question | Why the X-Ray cannot answer it | What answers it |
|---|---|---|
| Is a compressor left running idle at night? | Finding 5 gives the total base load, not which machine draws it | PowerTag on the compressor feeder (M7) |
| How long and how costly is a furnace hold? | A 15-minute block averages a 10–30 minute hold with other loads; there is no furnace channel | Rope 2000 A on the furnace input (M9), one-minute data, heat detection |
| Does coil cooling run long after the last heat? | Cooling is a small load inside the site total | PowerTag on the cooling feeder (M8) and the OEM's written after-run requirement |
| Which feeder caused a demand spike? | Only the site block is visible | Feeder sensors (M2–M8) |
| What is the harmonic distortion? | The tariff meter file has no THD | A class A power-quality measurement at the point of common coupling on the HT side, where compliance is judged; the PM2230 at M1 then tracks the plant's own distortion |

### Labour-days (planning assumption)

| Task | Labour-days |
|---|---|
| Site visit: bills, calendar, heat-log briefing, single-line photo | 0.5 |
| File import and data checks (gaps, clock, block alignment) | 0.5 |
| Analysis of findings 1–7 | 1.5 |
| Report and review meeting with the owner | 1.0 |
| **Total** | **3.5** (plus travel within the Coimbatore cluster) |

At ₹25,000 this is about ₹7,100 per labour-day before travel, with no hardware and no installation. The X-Ray alone is not a detailed energy audit by a BEE-empanelled auditor, so it does not qualify for the TN PEACE audit subsidy unless delivered with one.

### The metering decision at the end

| What the X-Ray shows | Next step |
|---|---|
| A large night/Sunday base load | Full kit, so the base load can be traced to feeders |
| A small unexplained base load | A walk-round with the electrical in-charge first; equipment only if that does not explain it |
| Site kWh per tonne varies widely between days with similar heats | Starter kit (furnace input + incomer): heat-level SEC and holding time |
| PF near a tier boundary, or a harmonics compensation line on the bill | Starter kit (the PM2230 tracks PF and THD); size APFC and filters only after a power-quality measurement at the HT supply point |
| Peak share of energy high and heats movable | Heat log plus the next-day plan; Starter kit to verify heat by heat |
| Nothing material | Stop; the plant keeps the report and the data |

## 5. Sample findings page (simulated)

> **SAMPLE PAGE. SIMULATED PLANT. NOT A REAL CUSTOMER.** Every number below comes from the prototype's saved evidence files (demo clock 28 Nov 2026 20:05 IST; the build is named in [VALIDATION.md](../VALIDATION.md)). They use the simulated plant's main meter in 15-minute blocks, the same shape a TNPDCL load-survey file has. They are simulated, not results from a plant.

---

**UrjaLens Energy X-Ray** · Sri Murugan Castings (simulated) · Coimbatore · TNERC HT Tariff I · Contract demand 1,900 kVA · Period **1–28 Nov 2026** to the demo clock (MD history Aug–Nov) · Input: 15-minute blocks, 28 days, 99.6% of minutes present (last 30 full days); heat log: 293 of 308 detected heats matched to a weight (last 30 full days)

| | Finding | Number | What to do |
|---|---|---|---|
| 1 | Energy in peak hours (06–10, 18–22) | 1,65,979 of 3,69,911 kWh = **44.9%** of kWh; peak premium **₹3,11,211** for 1–28 Nov (1,65,979 × ₹7.50 × 25%) | Trial the next-day heat plan. On the simulated plant it moves 580 kWh out of the peak on the next production day (₹1,088) |
| 2 | Maximum demand against the 1,710 kVA floor | Max 15-min MD **1,826.6 kVA** on **28 Nov 06:30**; billed on the floor in **3 of 4 months** (Aug 1,669, Sep 1,655, Oct 1,590 kVA) | November is billed on 1,827 kVA: ₹70,917 a month above the floor if such a block repeats. This is a risk, not a saving. Stagger sand-plant and furnace starts |
| 3 | Contract-demand check | Candidate **1,800 kVA** saves **₹4.52 lakh/yr** on the complete months (Aug–Oct); no complete month exceeded it, but the 28 Nov 06:30 block (1,826.6 kVA) would have | Owner decision after 3 months of MD well under the new floor; check the Supply Code procedure and the excess-demand levy |
| 4 | Power factor | Nov 2026 to date **0.98**: above the 0.90 threshold, so no compensation tier; compensation **₹0** | No bill action. The 27 Nov APFC stage dip (PF 0.92) is information only; keep the APFC maintained |
| 5 | Night base load | A normal night draws about **5 kW** (27 Nov, 00:00–06:00 median). On **28 Nov 00:00–06:00 the site drew about 55 kW** (median): about **270 kWh** more, about **₹1,940** for that one night at the night and normal rates | Walk the plant at night; the file shows the load but not the machine. Meter the compressor and cooling feeders to find it |
| 6 | Bill reconciliation | Not applicable on the simulated plant: there is no separate TNPDCL bill. On a real plant the file's kWh, peak kWh (here 1,65,979) and night kWh (here 1,904) are checked line by line against the bill | Raise any unexplained difference with TNPDCL |
| 7 | Energy per tonne | Site **1,385 kWh/t good** over the 12 production days in 1–27 Nov on which every heat has a weight and the meter record is complete (includes auxiliaries; good tonnes at an assumed 65% yield); range **1,344–1,420** across those days | 11 other production days cannot be used: 10 have a detected heat that could not be matched to a weight and 1 has a meter gap. Weigh every heat and check the count against the pour log. Furnace metering would then show each heat's energy and holding |

**What this page cannot see:** which machine runs at night; furnace holding time; cooling after-run; feeder-level demand spikes; THD.

**Recommended next step:** **Full kit**, because about 50 kW of extra night load appeared that the file cannot trace. Full kit about ₹6.2–7.9 lakh installed at MRP; the Starter kit (about ₹2.7–3.7 lakh) would cover only the furnace and incomer. Planning ranges in `HARDWARE_BOM_AND_INSTALLATION.md`.

**Basis:** TNERC T.O. 7 of 2026 (§3.1.1.6–3.1.1.10, §3.1.2), electricity tax excluded. Simulated plant; model estimates, not a bill or an audit.

---

### Where each sample number comes from

| Finding | Evidence (all in [docs/evidence](../evidence/)) |
|---|---|
| 1, 4, 6 | The bot's bill reply for Nov 2026 (`bot_transcripts.md`, "what is my bill"): 3,69,911 kWh, peak 1,65,979 kWh, night 1,904 kWh, MD 1,827 kVA, PF 0.979; VALIDATION §11 |
| 2, 3 | `api/impact.json` → `owner_options.contract_demand` (monthly MD and candidate rows); VALIDATION §8; `api/actions_24h.json` (₹70,917 risk) |
| 4 (dip) | `api/actions_24h.json`, card "Power factor fell to 0.92" (₹0, information) |
| 5 | `api/overview.json` → `load.points` (28 Nov, 15-minute incomer kW, median 55.1 kW over 00:00–06:00, 302 kWh) and `api/renewables.json` → `day_profile` (27 Nov, median 5.1 kW, 31 kWh over the same hours). The difference in each block is priced at ₹7.125 to 05:00 and ₹7.50 after it |
| 7 | `api/mv.json` → `scatter` (daily kWh and liquid tonnes) for the days in `series`; the days left out are in `uncounted_days` |
| Input coverage | `api/carbon_passport_last_30d.json` → `data_quality`, `coverage` |

The installation allowance is in `HARDWARE_BOM_AND_INSTALLATION.md` §2; the price and the software fee are in the [write-up](../release/UrjaLens_Prototype_Writeup.pdf).

## Sources

Content paraphrased. Details in [`SOURCES_R2.md`](SOURCES_R2.md).

- TNERC Suo-motu T.O. No. 7 of 2026, §3.1.1.6 (PF tiers), §3.1.1.7 (90% floor), §3.1.1.8 (15-min MD), §3.1.1.9–3.1.1.10 (peak and night), §3.1.2 (₹608/kVA, 750 paise/kWh): [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf). The rates are the same as in T.O. 6 of 2025.
- TNPDCL HT bill lines used in the reconciliation: [Aug 2025 bill (PRIST)](https://www.prist.ac.in/wp-content/uploads/2025/09/BillFor8-2025.pdf).
- TN PEACE audit subsidy needs a BEE-empanelled auditor: [TN single-window portal](https://tnswp.com/DIGIGOV/TN-pages/msme-tnswp.jsp?pagedisp=static).
