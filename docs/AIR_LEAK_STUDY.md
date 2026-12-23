# MetroPT-3 air-leak validation study

This study tests UrjaLens's compressed-air leak physics on a real industrial compressor with published failure reports: the **MetroPT-3** dataset (UCI Machine Learning Repository id 791). It follows a chronological split and locks its rules before evaluating any test-period reading.

## 1. Source verification and licence

Verified directly against UCI Machine Learning Repository, the bundled `Data Description_Metro.pdf`, and Crossref on 22 December 2026:

- **Dataset**: MetroPT-3 Dataset (UCI id 791) — https://archive.ics.uci.edu/dataset/791/metropt+3+dataset
- **Download archive**: https://archive.ics.uci.edu/static/public/791/metropt+3+dataset.zip (218,381,995 bytes)
- **Archive checksums**: SHA-256 `aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a`, MD5 `c6fb0621aaa9230f90b2924f6f4ef774`
- **DOI**: https://doi.org/10.24432/C5VW3R
- **Licence**: **Creative Commons Attribution 4.0 International (CC BY 4.0)** — https://creativecommons.org/licenses/by/4.0/legalcode ("allows for the sharing and adaptation of the datasets for any purpose, provided that the appropriate credit is given")
- **Creators**: Narjes Davari, Bruno Veloso, Rita P. Ribeiro, and João Gama (INESC TEC and University of Porto, Portugal)
- **Sampling interval (resolved)**: The bundled PDF describes 15,169,480 raw points logged at 1 Hz from February to August 2020. The distributed CSV (`MetroPT3(AirCompressor).csv`) contains **1,516,948 rows** (`2020-02-01 00:00:00` to `2020-09-01 03:59:50`), zero nulls, index stepping by exactly 10, and actual timestamp differences of median **10 s (0.1 Hz)** (99% in `[9, 12]` s). The CSV is a 10:1 sample of the 1 Hz stream. No timezone offset is supplied; timestamps are kept on the dataset's recorded clock.
- **Citations**:
  1. Davari, N., Veloso, B., Ribeiro, R. P., Pereira, P. M., & Gama, J. (2021). *Predictive maintenance based on anomaly detection using deep learning for air production unit in the railway industry.* 2021 IEEE 8th International Conference on Data Science and Advanced Analytics (DSAA), 1–10. DOI: `10.1109/DSAA53316.2021.9564181`.
  2. Veloso, B., Ribeiro, R. P., Gama, J., & Pereira, P. M. (2022). *The MetroPT dataset for predictive maintenance.* Scientific Data, 9(1), 764. DOI: `10.1038/s41597-022-01877-3` (CC BY 4.0).
  3. Barros, M., Veloso, B., Pereira, P. M., Ribeiro, R. P., & Gama, J. (2020). *Failure detection of an air production unit in the operational context.* Springer, 61–74. DOI: `10.1007/978-3-030-66770-2_5`.
  4. Dataset record: Davari, N., Veloso, B., Ribeiro, R., & Gama, J. (2021). *MetroPT-3 Dataset* [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5VW3R.

### Related dataset survey (bounded search)

- **MetroPT 2022 (Zenodo 6854240, CC BY 4.0)**: 1.65 GB single CSV (`dataset_train.csv`), same research group and metro system, described in Veloso et al. (2022). Contains Air Dryer and Oil leak failures in 2022. Good future follow-on check; not downloaded here because MetroPT-3 is smaller (209 MB ZIP) and has four air leaks matching UrjaLens's detector.
- **HIPE (Zenodo 14054902, CC BY 4.0)**: industrial electricity traces without labelled compressor air-leak or foundry faults.
- **IDMT-ISA-Compressed-Air (Fraunhofer / Zenodo)**: acoustic microphone leak recordings, not electrical power or current.
- **Induction-motor fault datasets (Zenodo / Kaggle)**: lab waveform recordings (broken rotor bars, inter-turn shorts, PMSM drives), not duty-cycle air-leak or furnace energy traces.

No openly licensed real induction-furnace or foundry dataset with labelled energy/fault events was found in this bounded search.

## 2. Published failure windows

Quoted verbatim from `Data Description_Metro.pdf` and the UCI id 791 record:

| ID | Source Nr. | Start | End | Failure | Severity | Source report note |
|---|---|---|---|---|---|---|
| F1 | #1 | `2020-04-18 00:00` | `2020-04-18 23:59` | Air leak | High stress | *(none)* |
| F2 | #1 *(sic)* | `2020-05-29 23:30` | `2020-05-30 06:00` | Air Leak | High stress | `"Maintenance on 30Apr at 12:00"` *(sic; likely 30 May)* |
| F3 | #3 | `2020-06-05 10:00` | `2020-06-07 14:30` | Air Leak | High stress | `"Maintenance on 8Jun at 16:00"` |
| F4 | #4 | `2020-07-15 14:30` | `2020-07-15 19:00` | Air Leak | High stress | `"Maintenance on 16Jul at 00:00"` |

The source table prints `#1` twice and writes `30Apr` for the late-May maintenance note. Both are preserved as published.

## 3. Pre-registered evaluation protocol (locked before viewing test results)

Before inspecting any March–August 2020 sensor values or scores, only dataset schema, timestamp gaps, and February 2020 healthy distributions were examined. The following protocol is fixed:

### 3.1 Chronological split

- **Training (healthy calibration) period**: `2020-02-01 00:00:00` to `2020-03-01 00:00:00` (29 calendar days, 214,850 rows, 0 published failures). Matches UCI's recommended split ("first month for training, rest for testing"). All state thresholds, feature baselines, scales, learned-model weights, and alarm thresholds are fit strictly on February 2020.
- **Test period**: `2020-03-01 00:00:00` to `2020-09-01 04:00:00` (184.17 calendar days, 1,302,098 rows, all 4 published failures).
- No threshold, feature, or rule may be tuned after inspecting test-period outcomes.

### 3.2 Gaps and hourly aggregation

- **Contiguous segments**: Split whenever `ts[i] - ts[i-1] > 60 s` (6× the nominal 10 s step). Never interpolate, fill, or bridge across gaps. (In the full file there are 331 gaps > 60 s, 230 > 600 s, and 160 > 3,600 s, reflecting overnight depot stabling.)
- **Sample duration**: Forward timestamp difference inside the same segment when `0 < dt <= 60 s`; otherwise the segment's nominal 10 s step.
- **Transitions and cycles**: Load-start transitions and complete loaded/off cycle durations are counted strictly within a single contiguous segment. Incomplete cycles cut by a segment edge are excluded from cycle-length averages.
- **Hourly bins**: Fixed clock-aligned 1-hour bins (`floor('h')`). A bin is **valid** iff observed duration `obs_s >= 1,800 s` (≥ 50% coverage). Invalid hours carry `null` scores and never count as healthy or alarm hours.

### 3.3 Detection, lead time, and false-alarm rules

- **Alarm persistence**: A bin triggers an alarm (`alarm = True`) when both it and the immediately preceding calendar hour (`t - 1 h`) are valid and strictly exceed the locked threshold (`score > threshold`). Requiring two consecutive calendar hours suppresses single-hour spikes and prevents chaining across overnight gaps.
- **Locked threshold rule**: For every continuous anomaly score, `threshold = p99` (99th percentile) across valid **February 2020** hours. No test-period tuning.
- **Pre-fault warning zone**: For each failure `F_i`, `[start_i - 48 h, end_i]`.
  - **Detected**: at least one alarm hour falls inside `[start_i - 48 h, end_i]`. We also report separately whether an alarm occurred strictly **during** `[start_i, end_i]` vs **early** in `[start_i - 48 h, start_i)`.
  - **Lead time (hours)**: `start_i - first_alarm_ts` inside `[start_i - 48 h, end_i]`. Positive = hours *before* reported start; negative = hours *after* reported start.
- **Post-failure exclusion buffer**: `(end_i, end_i + 24 h]` is excluded from false-alarm counting for every failure (uniform rule, avoiding the `30Apr` typo in F2; F3's maintenance note sits 25.5 h after `end`, so 1.5 h of post-F3 repair time may fall inside healthy hours and is disclosed).
- **Healthy test hours**: All valid test-period hours outside every `[start_i - 48 h, end_i + 24 h]` buffer.
- **False alarms**:
  - **Episodes**: Consecutive alarm hours within the healthy set merge into one episode as long as no 2 consecutive valid healthy hours remain below threshold and no gap exceeds 6 h between alarm hours. Reported both per **healthy observed week** (`168` valid healthy hours) and per **healthy calendar week** (`healthy_span_days / 7`).
  - **Alarm hours**: Total healthy alarm hours per healthy observed week and fraction of healthy hours in alarm.
- **Forbidden summary metric**: Headline accuracy is **not** used because four short failures over six months create severe class imbalance (an always-normal model scores ~98% accuracy while catching 0 of 4 leaks).

### 3.4 Models and baselines

All calibrated strictly on February 2020:

1. **Always normal (baseline A)**: Never alarms. Expected: 0/4 detected, 0.0 false alarms/week.
2. **Fixed duty threshold (baseline B)**: Loaded duty `load_s / obs_s` alone, threshold = Feb `p99`, 2-hour persistence.
3. **Power-only explainable (`air_health.py` primary)**: Uses only `Motor_current` (single scalar signal matching a clip-on CT sensor). Unsupervised 1D 3-means on Feb `Motor_current` separates OFF, UNLOADED, and LOADED states (midpoints of sorted centroids). Hourly features: `duty`, `powered_duty`, `starts_per_h`, `mean_load_cycle_s`, `mean_off_s`. Composite score is the mean of available one-sided robust z-scores clipped to `[0, 10]` on `(+duty, +starts_per_h, +mean_load_cycle_s, -mean_off_s)`, with scale floor `max(1.4826 * MAD, IQR / 1.349, 0.10 * |median|)`.
4. **Power + pressure (comparison, needs pressure sensor)**: Same explainable robust excess mean, adding `(-TP3_median)` (floor `0.10 bar`) and `(+frac(TP3 < 8.2 bar))` (8.2 bar is the published MPG cut-in pressure; floor `0.05`).
5. **Isolation Forest (learned, power-only, pure numpy)**: Unsupervised ensemble of 100 random isolation trees (subsample size 256, fixed seed 42) trained strictly on standardized February 2020 power-only features (`duty`, `powered_duty`, `starts_per_h`, `mean_load_cycle_s`, `mean_off_s`; missing cycle/off values filled with February median). Supervised logistic regression is intentionally **not** used because February contains zero labelled failures; training supervised weights on March–August would violate the chronological split.
6. **Product-rule diagnostic (`detectives.py` analogy)**: Checks whether a rolling 28-day duty-delta rule analogous to `machine_health` (`duty - trailing_28d_median >= +10 pp`) triggers on the failures and healthy weeks. Because MetroPT-3 lacks a factory shift schedule, this uses all valid hours rather than no-demand hours only.

### 3.5 Illustrative foundry cost translation (never Porto savings)

For any detected leak with positive excess duty `Δd = max(0, mean_window_duty - feb_median_duty)`, the study shows an **illustrative estimate for Sri Murugan Castings (1.5 t foundry, Tamil Nadu)** using `engine/urjalens/config.py`:

```
extra_duty_hours_per_day = Δd × 16 shift hours
extra_kwh_per_day        = extra_duty_hours_per_day × 40 kW (compressor_prod_air_kw)
extra_rs_per_300_day_yr  = extra_kwh_per_day × 300 days × ₹7.50/kWh (TN HT base rate)
```

If excess load displaces unloaded running (8 kW) rather than off-time, the net power increment is 32 kW (80% of the 40 kW figure). Both are assumptions. These figures illustrate what the same duty increase would cost on a 40 kW foundry compressor in Tamil Nadu; they are **not** Porto train savings.

## 4. Results

<!-- AIR_LEAK_RESULTS:BEGIN -->
All figures below were generated deterministically by `scripts/metropt_study.py` using the locked February 2020 calibration (`threshold = Feb p99`, 2 consecutive valid calendar hours).

### Model comparison (March–August 2020 test period)

Test span: `2020-03-01T00:00:00` to `2020-09-01T04:00:00` (3,622 valid hours across 4,420 calendar hours; 3,302 healthy valid hours = 19.65 observed weeks outside the `[−48 h, +24 h]` failure buffers).

| Model | Threshold (Feb p99) | Detected (warn zone) | Detected (during) | False-alarm episodes | FA / obs week | FA / cal week | FA hours / obs week | Healthy alarm share |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Always normal (baseline A) | n/a | 0/4 | 0/4 | 0 | 0.00 | 0.00 | 0.00 | 0.00% |
| Fixed duty threshold (baseline B) | 0.115 | 4/4 | 4/4 | 194 | 9.87 | 8.06 | 49.51 | 29.47% |
| Power-only explainable (CT only) | 3.741 | 4/4 | 4/4 | 207 | 10.53 | 8.60 | 55.61 | 33.10% |
| Power + pressure (TP3) | 2.518 | 4/4 | 4/4 | 208 | 10.58 | 8.64 | 55.51 | 33.04% |
| Isolation Forest (power-only, numpy) | 0.649 | 4/4 | 4/4 | 201 | 10.23 | 8.35 | 46.60 | 27.74% |
| Rolling 28 d duty delta >= +10 pp | 10.000 | 4/4 | 4/4 | 43 | 2.19 | 1.79 | 11.04 | 6.57% |

### Failure-by-failure results (Power-only explainable, locked Feb p99)

| Failure | Reported window | Mean duty | Result | Early? | During? | First alarm | Lead time (h, + = before) | Alarm h in zone | Peak score |
|---|---|---:|---|---|---|---:|---:|---:|---:|
| F1 (#1) | `2020-04-18 00:00` – `2020-04-18 23:59` | 98.6% | Detected | yes | yes | 2020-04-16 11:00 | +37.0 | 25 | 5.50 |
| F2 (#1 (sic)) | `2020-05-29 23:30` – `2020-05-30 06:00` | 86.5% | Detected | yes | yes | 2020-05-28 08:00 | +39.5 | 29 | 7.32 |
| F3 (#3) | `2020-06-05 10:00` – `2020-06-07 14:30` | 100.0% | Detected | yes | yes | 2020-06-03 12:00 | +46.0 | 53 | 7.03 |
| F4 (#4) | `2020-07-15 14:30` – `2020-07-15 19:00` | 81.6% | Detected | yes | yes | 2020-07-14 22:00 | +16.5 | 22 | 8.65 |

### Failure-by-failure comparison across detectors

| Failure | Fixed duty | Power-only | Power + pressure | Isolation Forest | Rolling +10 pp |
|---|---|---|---|---|---|
| F1 | Detected (+48.0 h) | Detected (+37.0 h) | Detected (+26.0 h) | Detected (+37.0 h) | Detected (-1.0 h) |
| F2 | Detected (+39.5 h) | Detected (+39.5 h) | Detected (+47.5 h) | Detected (+39.5 h) | Detected (-0.5 h) |
| F3 | Detected (+47.0 h) | Detected (+46.0 h) | Detected (+46.0 h) | Detected (+47.0 h) | Detected (+47.0 h) |
| F4 | Detected (+16.5 h) | Detected (+16.5 h) | Detected (+16.5 h) | Detected (+16.5 h) | Detected (+13.5 h) |

### What drove power-only detections (mean component z-score during failure window)

| Failure | Duty z | Starts/h z | Load cycle z | Short off-time z |
|---|---:|---:|---:|---:|
| F1 | 10.00 | 0.00 | 0.00 | 0.00 |
| F2 | 9.28 | 1.43 | 5.00 | 3.85 |
| F3 | 10.00 | 0.14 | 5.00 | 5.06 |
| F4 | 10.00 | 2.00 | 7.77 | 4.16 |

### Illustrative foundry cost translation (NOT Porto train savings)

Using `engine/urjalens/config.py` (`16 h/day`, `40 kW` loaded / `32 kW` above unload, `300` days/yr, `Rs 7.50/kWh` TN HT base rate) against February's healthy median duty of `6.04%`:

| Failure | Duty during failure | Excess duty (pp) | Extra h/day (16 h shift) | Loaded-power basis (Rs/yr) | Above-unload basis (Rs/yr) |
|---|---:|---:|---:|---:|---:|
| F1 | 98.6% | 92.6 | 14.81 | Rs 13,32,803 | Rs 10,66,242 |
| F2 | 86.5% | 80.5 | 12.87 | Rs 11,58,596 | Rs 9,26,877 |
| F3 | 100.0% | 93.9 | 15.03 | Rs 13,52,644 | Rs 10,82,115 |
| F4 | 81.6% | 75.5 | 12.09 | Rs 10,87,955 | Rs 8,70,364 |

### Key findings (honest summary)

- Power-only explainable (clip-on CT equivalent, locked Feb p99): caught 4 of 4 failures (4 during the reported window), with 207 false-alarm episodes (10.53 per healthy observed week, 33.10% of healthy hours).
- Fixed duty baseline: caught 4/4 with 194 false-alarm episodes (9.87/obs week).
- Power + pressure (adding TP3 bar): caught 4/4 with 208 false-alarm episodes (10.58/obs week).
- Isolation Forest (power-only, numpy, 100 trees): caught 4/4 with 201 false-alarm episodes (10.23/obs week).
- Rolling 28-day duty delta >= +10 pp (detectives.py machine_health analogy): caught 4/4 with 43 false-alarm episodes (2.19/obs week).
- Healthy test-period hourly duty median 11.01% (p95 35.51%) vs February training median 6.04% (p95 9.62%).

### Post-hoc diagnostic: why false alarms were high (does NOT alter the locked protocol)

Healthy test-period hours broken down by month (excluding `[−48 h, +24 h]` around F1–F4), using locked February `p99` for `power_only`:

| Month | Healthy valid h | Duty median | Duty p95 | Power-only alarm share | Alarm h |
|---|---:|---:|---:|---:|---:|
| 2020-03 | 636 | 10.2% | 100.0% | 26.9% | 171 |
| 2020-04 | 465 | 7.7% | 17.9% | 12.0% | 56 |
| 2020-05 | 525 | 8.0% | 98.6% | 32.0% | 168 |
| 2020-06 | 515 | 12.1% | 100.0% | 53.4% | 275 |
| 2020-07 | 552 | 11.6% | 20.2% | 41.3% | 228 |
| 2020-08 | 608 | 11.0% | 17.8% | 32.1% | 195 |
| 2020-09 | 1 | 6.6% | 6.6% | 0.0% | 0 |

Post-hoc threshold sensitivity (why continuous-duty saturation hurt the averaged `power_only` composite):

| Detector & threshold | Caught | F1 | F2 | F3 | F4 | Healthy alarm h | Healthy h / obs wk |
|---|---:|---|---|---|---|---:|---:|
| power_only > 3.74 (locked) | 4/4 | hit | hit | hit | hit | 1093 | 55.6 |
| power_only > 4.50 | 4/4 | hit | hit | hit | hit | 649 | 33.0 |
| power_only > 5.00 | 2/4 | miss | hit | miss | hit | 402 | 20.4 |
| power_only > 6.50 | 2/4 | miss | hit | miss | hit | 123 | 6.3 |
| fixed_duty > 11.5% (locked) | 4/4 | hit | hit | hit | hit | 973 | 49.5 |
| fixed_duty > 20.0% | 4/4 | hit | hit | hit | hit | 184 | 9.4 |
| fixed_duty > 30.0% | 4/4 | hit | hit | hit | hit | 146 | 7.4 |
| fixed_duty > 50.0% | 4/4 | hit | hit | hit | hit | 139 | 7.1 |
| fixed_duty > 70.0% | 4/4 | hit | hit | hit | hit | 136 | 6.9 |

Two real-world effects drive the false-alarm burden: (1) normal baseline duty nearly doubled after February (from 6.0% to 10–12% in March and June–August), placing the static February `p99` (11.5%) right on top of normal summer operation; and (2) unlabelled sustained high-duty runs occurred outside the four published failure buffers in March, May and June (`duty_p95` = 98.5–100.0%). In addition, during continuous 98.6–100% duty (F1 and F3), load cycles never finish within the hour and `starts_per_h` drops to 0, dragging the averaged `power_only` score down to ~5.0; plain `fixed_duty` does not suffer from that saturation effect.
<!-- AIR_LEAK_RESULTS:END -->

## 5. Reproduce

On Linux (or VM) from the repo root, after downloading the verified ZIP from UCI:

```bash
python scripts/metropt_study.py /path/to/metropt+3+dataset.zip
```

The script verifies the SHA-256 digest, runs the locked February-trained study, updates the results block above, writes `docs/air_leak_study.json`, and writes the compact browser extract `web/src/airleak.json`. Raw data are never committed.
