# Independent evidence and reproduction

The public industrial readings test meter analysis. The Coimbatore references provide engineering context. Neither supplies a baseline and follow-up from a foundry using UrjaLens. All intervention outcomes in Factory lab are paired simulations. No operator study or equipment installation has been completed.

## Real compressor with documented air leaks (MetroPT-3, 2020)

Narjes Davari, Bruno Veloso, Rita P. Ribeiro and João Gama (2021), [MetroPT-3 Dataset (UCI Machine Learning Repository, id 791)](https://archive.ics.uci.edu/dataset/791/metropt+3+dataset), DOI [10.24432/C5VW3R](https://doi.org/10.24432/C5VW3R), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode). Accompanying papers: Davari et al. (2021, IEEE DSAA, DOI `10.1109/DSAA53316.2021.9564181`) and Veloso et al. (2022, *Scientific Data* 9:764, DOI [10.1038/s41597-022-01877-3](https://doi.org/10.1038/s41597-022-01877-3)).

Download the ZIP from UCI (`https://archive.ics.uci.edu/static/public/791/metropt+3+dataset.zip`, 218,381,995 bytes, SHA-256 `aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a`). From the repository root run `python scripts/metropt_study.py path/to/metropt+3+dataset.zip`. The script verifies the checksum without extracting the raw CSV into the repo, runs the pre-registered February-2020-calibrated study ([`AIR_LEAK_STUDY.md`](AIR_LEAK_STUDY.md)), writes [`air_leak_study.json`](air_leak_study.json) and outputs the compact browser file [`web/src/airleak.json`](../web/src/airleak.json) (76.8 KB). Attribution is recorded in [`data/public/metropt3/README.md`](../data/public/metropt3/README.md).

Under the locked chronological split (train Feb 2020, test Mar–Aug 2020, 3,622 valid hours, 4 published High-stress air leaks):

- **Power-only explainable (clip-on CT equivalent, locked Feb p99)**: 4/4 detected (4 during the reported windows), **207 false-alarm episodes** (10.53 per healthy observed week, 33.1% of healthy hours).
- **Fixed duty baseline (Feb p99 = 11.5%)**: 4/4 detected, 194 false-alarm episodes (9.87/obs week).
- **Power + pressure (adding TP3 bar)**: 4/4 detected, 208 false-alarm episodes (10.58/obs week).
- **Isolation Forest (power-only, numpy, 100 trees)**: 4/4 detected, 201 false-alarm episodes (10.23/obs week). Learning did not beat fixed-duty physics.
- **Rolling 28-day duty delta >= +10 pp (`detectives.py` `machine_health` analogy)**: 4/4 detected, **43 false-alarm episodes** (2.19/obs week, 6.6% of healthy hours).

Normal healthy hourly duty drifted from 6.04% median in February to 11.01% median in March–August (with unlabelled sustained high-duty runs outside the 4 published failure windows in March, May and June). This dataset is a metro train air production unit, not an Indian foundry compressor; any rupee figures shown alongside it are explicitly labelled illustrative translations to our configured 40 kW foundry compressor and Tamil Nadu tariff, never Porto train savings.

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

- The [Ammarun Foundries audit hosted by BEE](https://sidhiee.beeindia.gov.in/images/DigitalLibrary/637876946453666768.pdf#page=20), sections 3.1.1–3.1.3, estimates 695.8 kWh per tonne of liquid metal on a 1,000 kW furnace with a 1,500 kg crucible. The replacement specification in the text is 600 while the economic calculation uses 580. UrjaLens uses neither projected value as measured performance. The simulated FG260 target is an independent assumption.
- [BEE cluster mapping, Coimbatore table 4.2.6.4](https://sidhiee.beeindia.gov.in/images/DigitalLibrary/638895821125185325.pdf#page=80) gives 858, 875 and 1,222 kWh per tonne of casting production for large, medium and small induction foundries respectively. Different products, outsourcing and yield limit comparisons with the twin's site kWh per good tonne. These published figures are cited as facts. No BEE report, table image, site trace or operator log is redistributed.
- The [Korean steel meter data](../data/public/uci_steel_industry/README.md) remain a separate [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) test of regression fit. Its holdout error of 27.95% exceeded the prototype's 25% threshold. Without a production log, the data cannot establish why the model missed.

## Procurement cross-check

The dated Schneider list underlying the [pilot budget](submission/HARDWARE_BOM_AND_INSTALLATION.md) uses ₹40,550 for METSEPM2230D. An independent [Eleczo listing for this exact model](https://www.eleczo.com/schneider-electric-easylogic-pm2230-power-energy-meter-cl-0-5s-1rs485-port.html) displayed ₹19,522.39 including taxes and marked pricing subject to request when consulted on 19 December 2026. This is an indicative retail listing. The base model retains its dated price assumptions. Obtain a written quote including accessories, labour and commissioning before relying on payback.

The [published Schneider register list](https://www.se.com/es/es/faqs/FA279161/) supports the two PM2230 entries in the [edge template](EDGE_LAB.md). The loopback emulator exercises the read path. An integrator still needs to verify the site-specific device map and readings.
