# MetroPT-3 Dataset (UCI id 791)

Real industrial compressor sensor data from the Air Production Unit (APU) of a Metro do Porto train (Portugal), February to August 2020.

- **Source**: UCI Machine Learning Repository — https://archive.ics.uci.edu/dataset/791/metropt+3+dataset
- **DOI**: https://doi.org/10.24432/C5VW3R
- **Licence**: Creative Commons Attribution 4.0 International (CC BY 4.0) — https://creativecommons.org/licenses/by/4.0/legalcode
- **Creators**: Narjes Davari, Bruno Veloso, Rita P. Ribeiro, and João Gama (INESC TEC and University of Porto)
- **Raw archive (not committed)**: `https://archive.ics.uci.edu/static/public/791/metropt+3+dataset.zip` (218,381,995 bytes; SHA-256 `aab991a970e58210de853bb8078ce0e63abb4d9412fdc5c79792dae3d8e1721a`)

## Citations

1. Davari, N., Veloso, B., Ribeiro, R. P., Pereira, P. M., & Gama, J. (2021). *Predictive maintenance based on anomaly detection using deep learning for air production unit in the railway industry.* 2021 IEEE 8th International Conference on Data Science and Advanced Analytics (DSAA), 1–10. DOI: `10.1109/DSAA53316.2021.9564181`.
2. Veloso, B., Ribeiro, R. P., Gama, J., & Pereira, P. M. (2022). *The MetroPT dataset for predictive maintenance.* Scientific Data, 9(1), 764. DOI: `10.1038/s41597-022-01877-3`.
3. Barros, M., Veloso, B., Pereira, P. M., Ribeiro, R. P., & Gama, J. (2020). *Failure detection of an air production unit in the operational context.* Springer, 61–74. DOI: `10.1007/978-3-030-66770-2_5`.
4. Davari, N., Veloso, B., Ribeiro, R., & Gama, J. (2021). *MetroPT-3 Dataset* [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5VW3R.

## Note on sampling and labels

The accompanying PDF reports 15,169,480 points logged at 1 Hz. The distributed CSV (`MetroPT3(AirCompressor).csv`) contains 1,516,948 rows (index step 10, median spacing 10 s / 0.1 Hz) spanning `2020-02-01 00:00:00` to `2020-09-01 03:59:50`. Four High-stress air-leak failure windows are published in the source PDF and UCI record. See [`docs/AIR_LEAK_STUDY.md`](../../../docs/AIR_LEAK_STUDY.md) for the exact table (including source numbering and date typos).

## Use in UrjaLens

The raw ZIP is never committed. Run `python scripts/metropt_study.py /path/to/metropt+3+dataset.zip` to verify the checksum and regenerate `docs/air_leak_study.json` and the compact browser extract `web/src/airleak.json`. It tests compressed-air leak detection only; it is a metro train APU, not an Indian foundry compressor.
