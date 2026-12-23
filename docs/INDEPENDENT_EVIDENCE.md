# Independent evidence and reproduction

The public industrial readings test meter analysis. The Coimbatore references provide engineering context. Neither supplies a baseline and follow-up from a foundry using UrjaLens. All intervention outcomes in Factory lab are paired simulations. No operator study or equipment installation has been completed.

## Real compressors with documented air leaks (MetroPT-3 2020 & MetroPT 2022 holdout)

Two openly licensed datasets from the same Porto metro research group (both [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode)) test UrjaLens's clip-on-current air-leak physics. MetroPT-3 (2020) was used as development data; **MetroPT 2022 was held out for one locked, untouched run**.

- **Development — MetroPT-3 (2020)**: Narjes Davari, Bruno Veloso, Rita P. Ribeiro and João Gama (2021), [UCI id 791](https://archive.ics.uci.edu/dataset/791/metropt+3+dataset), DOI [10.24432/C5VW3R](https://doi.org/10.24432/C5VW3R), SHA-256 `aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a`.
- **One-shot holdout — MetroPT (2022)**: Bruno Veloso, João Gama, Rita P. Ribeiro and Pedro Mota Pereira (2022), [Zenodo 6854240](https://zenodo.org/records/6854240), DOI [10.5281/zenodo.6854240](https://doi.org/10.5281/zenodo.6854240), paper [Scientific Data 9:764](https://doi.org/10.1038/s41597-022-01877-3). File `dataset_train.csv` (10,773,588 rows, 1 Hz, `Motor_current`), MD5 `83c713c0f8a6c2f24418cca999b2a8eb`, SHA-256 `3fd0788c1b8fb7753ac0a2047f487c87f59b8b36af2f5553e4990354ed86d168`.

Reproduce both deterministically from the repository root with `python scripts/metropt_study.py path/to/metropt+3+dataset.zip --holdout path/to/dataset_train.csv`. The script verifies both archive digests and the locked rule SHA-256 (`engine/urjalens/air_health.py`, `bbbe3a0cbcbaa9414c6af1c2aa723e349844db194e0b9b8d6466e9be264937ac`, locked `2026-12-23T01:04:43Z`), updates [`AIR_LEAK_STUDY.md`](AIR_LEAK_STUDY.md), writes [`air_leak_study.json`](air_leak_study.json) and outputs the compact browser file [`web/src/airleak.json`](../web/src/airleak.json) (104.9 KB). Attribution is recorded in [`data/public/metropt3/README.md`](../data/public/metropt3/README.md).

**One-shot holdout result (MetroPT 2022, Feb–Jun 2022, locked rule: +20 pp above 28-day median for 3 valid hours in a row):**

- **Locked rule (`28 d, +20 pp, 3 h`)**: **0 of 2** air leaks caught (H3 oil leak out of scope, missed), **2 unexplained alarms** (0.16/obs week, 0.55/calendar month, 0 of 2 ≥98% duty).
- **2-hour comparators**: Rolling `28 d, +10 pp, 2 h` (1/2 air leaks, 6 alarms / 0.47 wk), Fixed duty `Jan p99, 2 h` (1/2 air leaks, 3 alarms / 0.23 wk), and Old Study 1 composite `Jan p99, 2 h` (1/2 air leaks, 1 alarm / 0.08 wk) all caught **H1** (Clients pipe rupture) 3.1 h after start. Post-hoc inspection showed H1 jumped to 61.9% (+52.5 pp), dropped to 0.0% for one hour at 23:00, then hit 60.4% and 99.7%—breaking the 3-straight-hour counter. H2 (30-min air-dryer valve glitch) peaked at 19.3% hourly duty and was missed by every detector; H3 (oil leak) averaged 10.6% duty (below the 12.8% healthy median).

**First study / development result (MetroPT-3, Mar–Aug 2020, 3,622 valid hours, 4 High-stress air leaks):**

- **Locked rule (`28 d, +20 pp, 3 h`)**: 4/4 caught (`−2.0`, `−1.5`, `−2.0`, `+12.5` h), 7 unexplained alarms (0.36/obs week, 1.26/calendar month); **7 of 7 (100%)** contained ≥98% duty hours (125 of 132 alarm hours ≥98% duty).
- **Static Feb-p99 comparators** (all drowned by drift from 6.04% Feb median to 11.01% Mar–Aug median): Fixed duty 4/4 (194 episodes, 9.87/wk), Power-only composite 4/4 (207 episodes, 10.53/wk), Power + pressure TP3 4/4 (208 episodes, 10.58/wk), Isolation Forest numpy 4/4 (201 episodes, 10.23/wk). Machine learning did not beat the simple rule.

Both datasets are metro train air production units, not Indian foundry compressors; any rupee figures shown alongside them are explicitly labelled illustrative translations to our configured 40 kW foundry compressor and Tamil Nadu tariff, never Porto train savings.

## Two asset streams recorded in 2025

Christopher Flynn, Trevor Murphy, Joseph Walsh and Daniel Riordan (2026), [Industrial Asset-Level Electrical Energy Dataset from a Manufacturing Facility (15-Minute Aggregates)](https://doi.org/10.5281/zenodo.19180972), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [associated paper](https://doi.org/10.3390/data11050101). The authors have no role in the prototype.

Download the ZIP from the DOI record. From the repository root with Python 3.11 or later, run `python scripts/industrial_replay.py path/to/download.zip`. The script verifies the record's published checksum, reads the combined phase of two assets, rounds reliable non-negative kWh readings to six decimal places and produces [the adapted data](../web/src/industrial.json). Only aggregates and the selected sample for each asset ship with the app. The source licence applies to that extract.

| 2025 UTC | comp_a | comp_b |
|---|---:|---:|
| Expected 15-minute intervals | 35,040 | 35,040 |
| Rows present | 21,197 | 21,164 |
| Rows retained | 21,160 | 21,163 |
| July complete days | 31 | 31 |
| July kWh | 7,570.009 | 13,979.869 |
| July kWh during 22:00–05:00 UTC | 1,952.447 | 3,514.334 |

An absent interval could precede commissioning. An unreliable reading might reflect telemetry issues. Neither becomes a zero. Monthly totals exclude the whole UTC day whenever a reading is missing or fails screening. The sample uses the most complete month for each stream, breaking ties by number of reliable windows and then earliest date. The browser runs its CSV importer over the same 2,976 intervals per stream and compares totals within 0.001 kWh. The independent Python and TypeScript calculations use the same underlying readings. The overnight window is descriptive. Production schedules are unknown.

## Indian reference points

- The [detailed project report on Ammarun Foundries, prepared for BEE in 2018](https://web.archive.org/web/20220804224609/http://sidhiee.beeindia.gov.in/images/DigitalLibrary/637876946453666768.pdf) (archived copy, page 20; the original site is offline), sections 3.1.1–3.1.3, estimates 695.8 kWh per tonne of liquid metal on a 1,000 kW furnace with a 1,500 kg crucible. The replacement specification in the text is 600 while the economic calculation uses 580. UrjaLens uses neither projected value as measured performance. The simulated FG260 target is an independent assumption.
- BEE cluster mapping, Coimbatore table 4.2.6.4 (page 80; `638895821125185325.pdf` in BEE's document library, which went offline by December 2026, and we found no archived copy) gives 858, 875 and 1,222 kWh per tonne of casting production for large, medium and small induction foundries respectively. Different products, outsourcing and yield limit comparisons with the twin's site kWh per good tonne. These published figures are cited as facts. No BEE report, table image, site trace or operator log is redistributed.
- The [Korean steel meter data](../data/public/uci_steel_industry/README.md) remain a separate [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) test of regression fit. Its holdout error of 27.95% exceeded the prototype's 25% threshold. Without a production log, the data cannot establish why the model missed.

## Procurement cross-check

The dated Schneider list underlying the [pilot budget](submission/HARDWARE_BOM_AND_INSTALLATION.md) uses ₹40,550 for METSEPM2230D. An independent [Eleczo listing for this exact model](https://www.eleczo.com/schneider-electric-easylogic-pm2230-power-energy-meter-cl-0-5s-1rs485-port.html) displayed ₹19,522.39 including taxes and marked pricing subject to request when consulted on 19 December 2026. This is an indicative retail listing. The base model retains its dated price assumptions. Obtain a written quote including accessories, labour and commissioning before relying on payback.

The [published Schneider register list](https://www.se.com/es/es/faqs/FA279161/) supports the two PM2230 entries in the [edge template](EDGE_LAB.md). The loopback emulator exercises the read path. An integrator still needs to verify the site-specific device map and readings.
