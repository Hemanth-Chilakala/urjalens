# UrjaLens Energy X-Ray: what it delivers, and a sample findings page

**Status:** a proposed first offer. No Energy X-Ray has been delivered to any plant. The sample page in §5 uses the **simulated** Coimbatore foundry of the prototype; every number on it comes from the frozen evidence pack and is simulated. The price of ₹25,000 is an assumption in the UrjaLens plan.

## 1. What it is

A two-to-three-week desk study that needs **no hardware**. UrjaLens replays the plant's own **TNPDCL load-survey file** (the HT tariff meter, M0, the bill boundary) together with a **heat log** kept by the supervisor, and returns one page of findings priced on TNERC HT Tariff I (`TN_TARIFF_SHEET.md`). It ends with a decision: stop, or add furnace and feeder metering (Starter or Full kit, `HARDWARE_BOM_AND_INSTALLATION.md`).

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
| What is the harmonic distortion? | The tariff meter file has no THD | PM2230 at the incomer (M1), measured at commissioning |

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
| A large or unexplained night/Sunday base load | Full kit, so the base load can be traced to feeders |
| Site kWh per tonne varies widely between days with similar heats | Starter kit (furnace input + incomer): heat-level SEC and holding time |
| PF near a tier boundary, or a harmonics compensation line on the bill | Starter kit (the PM2230 measures PF and THD); size APFC/filters after measurement |
| Peak share of energy high and heats movable | Heat log plus the next-day plan; Starter kit to verify heat by heat |
| Nothing material | Stop; the plant keeps the report and the data |

## 5. Sample findings page (simulated)

> **SAMPLE PAGE. SIMULATED PLANT. NOT A REAL CUSTOMER.** Every number below comes from the frozen evidence pack of the prototype (demo clock 28 Nov 2026 20:05 IST, data revision `rc5ebbfe8bff09a4`), from the twin's incomer data in 15-minute blocks, the same frame a TNPDCL load-survey file gives. They are simulated, not results from a plant.

---

**UrjaLens Energy X-Ray** · Sri Murugan Castings (simulated) · Coimbatore · TNERC HT Tariff I · Contract demand 1,900 kVA · Period **1–28 Nov 2026** to the demo clock (MD history Aug–Nov) · Input: 15-minute blocks, 28 days, 99.6% of minutes present (last 30 full days); heat log: 305 of 314 detected heats matched (last 30 full days)

| | Finding | Number | What to do |
|---|---|---|---|
| 1 | Energy in peak hours (06–10, 18–22) | 1,72,528 of 3,77,546 kWh = **45.7%** of kWh; peak premium **₹3,23,490** for 1–28 Nov (1,72,528 × ₹7.50 × 25%) | Trial the next-day heat plan. On the twin it moves 580 kWh a day out of the peak (₹1,088/day), because both peaks sit inside the shift |
| 2 | Maximum demand against the 1,710 kVA floor | Max 15-min MD **1,824.5 kVA** on **28 Nov 06:30**; billed on the floor in **3 of 4 months** (Aug 1,670, Sep 1,687, Oct 1,619 kVA) | November is billed on 1,824 kVA: ₹69,611 a month above the floor if such a block repeats. Stagger sand-plant and furnace starts |
| 3 | Contract-demand check | Candidate **1,800 kVA** saves **₹3.73 lakh/yr** on the complete months (Aug–Oct); no complete month exceeded it, but the 28 Nov 06:30 block (1,824.5 kVA) would have | Owner decision after 3 months of MD well under the new floor; check the Supply Code procedure and the excess-demand levy |
| 4 | Power factor | Nov 2026 to date **0.98**: above the 0.90 threshold, so no compensation tier; compensation **₹0** | No bill action. The 28 Nov APFC stage dip (PF 0.92) is information only; keep the APFC maintained |
| 5 | Night base load | A normal night draws about **5 kW** (27 Nov, 00:00–05:00 median). On **28 Nov 00:00–06:00 the site drew about 50 kW**: about **270 kWh** more, about **₹1,900** for that one night at the night and normal rates | Walk the plant at night; the file shows the load but not the machine. Meter the compressor and cooling feeders to find it |
| 6 | Bill reconciliation | Not applicable on the simulated plant: there is no separate TNPDCL bill. On a real plant the file's kWh, peak kWh (here 1,72,528) and night kWh (here 1,876) are checked line by line against the bill | Raise any unexplained difference with TNPDCL |
| 7 | Energy per tonne | Site **1,430 kWh/t good** over 23 production days, 2–27 Nov (includes auxiliaries; good tonnes at an assumed 65% yield); range **1,359–1,674** across days | The range is wide: furnace metering would show heat-level SEC and holding |

**What this page cannot see:** which machine runs at night; furnace holding time; cooling after-run; feeder-level demand spikes; THD.

**Recommended next step:** **Full kit**, because a 50 kW night load appeared that the file cannot trace and the daily kWh per tonne varies widely. Full kit about ₹6.2–7.9 lakh installed at MRP; the Starter kit (about ₹2.7–3.7 lakh) would cover only the furnace and incomer. Planning ranges in `HARDWARE_BOM_AND_INSTALLATION.md`.

**Basis:** TNERC T.O. 6 of 2025 (§3.1.1.6–3.1.1.10, §3.1.2), electricity tax excluded. Simulated plant; model estimates, not a bill or an audit.

---

### Where each sample number comes from

| Finding | Evidence (all in `urjalens/docs/evidence/`) |
|---|---|
| 1, 4, 6 | The bot's bill reply for Nov 2026 (`bot_transcripts.md`, "what is my bill"): 3,77,546 kWh, peak 1,72,528 kWh, night 1,876 kWh, MD 1,824 kVA, PF 0.98; VALIDATION §11 |
| 2, 3 | `api/impact.json` → `owner_options.contract_demand` (monthly MD and candidate rows); VALIDATION §8; `api/actions_24h.json` (₹69,611 risk) |
| 4 (dip) | `api/actions_24h.json`, card "Power factor fell to 0.92" (₹0, information) |
| 5 | `api/overview.json` → `load.points` (28 Nov, 15-minute incomer kW, median 50.2 kW over 00:00–06:00) and `api/renewables.json` → `day_profile` (27 Nov, median 5.1 kW over 00:00–05:00); about 45 kW × (5 h × ₹7.125 + 1 h × ₹7.50) = about ₹1,945 |
| 7 | `api/mv.json` → `scatter` (daily kWh and liquid tonnes, 2–27 Nov) |
| Input coverage | `api/carbon_passport_last_30d.json` → `data_quality`, `coverage` |

The installation allowance is in `HARDWARE_BOM_AND_INSTALLATION.md` §2; the software fee and the no-subsidy downside are in the business model (write-up §11).

## Sources

Content paraphrased. Details in [`SOURCES_R2.md`](SOURCES_R2.md).

- TNERC T.O. No. 6 of 2025, §3.1.1.6 (PF tiers), §3.1.1.7 (90% floor), §3.1.1.8 (15-min MD), §3.1.1.9–3.1.1.10 (peak and night), §3.1.2 (₹608/kVA, 750 paise/kWh): [TNPDCL PDF](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf).
- TNPDCL HT bill lines used in the reconciliation: [Aug 2025 bill (PRIST)](https://www.prist.ac.in/wp-content/uploads/2025/09/BillFor8-2025.pdf).
- TN PEACE audit subsidy needs a BEE-empanelled auditor: [TN single-window portal](https://tnswp.com/DIGIGOV/TN-pages/msme-tnswp.jsp?pagedisp=static).
- Review finding addressed: `reviews/r2_astra.md` R2A15.
