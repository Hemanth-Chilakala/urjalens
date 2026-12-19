# UrjaLens 2.0: Read-Only Edge Gateway & Physical Lab Integration

This document describes the UrjaLens 2.0 read-only edge gateway software (`gateway/edge/`), the isolated local Modbus TCP meter emulator, the reproducible local demonstration (`gateway/demo.py`), the commissioning path to real industrial meters (EasyLogic PM2230 + PowerTag via EcoStruxure Panel Server PAS600), and the optional extra-low-voltage ESP32 + INA219 bench lab proof (`gateway/lab_esp32_ina219/`).

The legacy digital-twin simulator (`gateway/simulate_gateway.py`) is retained unchanged.

---

The PM2230 template uses total active power at register 3060 (kW) and total reactive power at 3068 (kvar). Both span two words and use read-only FLOAT32. See Schneider Electric [FAQ FA279161](https://www.se.com/es/es/faqs/FA279161/), attached PM2xxx register list v1001, rows 221 and 225. Only the published register numbers, type and units have been checked. Confirm the assumed one-based convention and word order with the installed device. The incomplete site template stays disabled pending PowerTag mapping and commissioning.

## 1. Architecture & Read-Only Safety Invariants

All core edge gateway modules use **only the Python 3 standard library** (`socket`, `socketserver`, `struct`, `sqlite3`, `urllib.request`, `http.server`, `threading`, `json`, `hashlib`), requiring zero external packages and zero outbound network access.

```
[Local Modbus TCP Emulator]          [Optional ESP32 + INA219 LV Bench]
  (127.0.0.1, FC03/FC04 only;          (<= 12V DC bench load, USB NDJSON,
   writes -> Exception 0x01)            read-only I2C, no AC mains)
              |                                      |
              v                                      v
  [ReadOnlyModbusClient]                      [INA219Adapter]
  (explicit host:port:unit,                   (<= 26V DC & V*I check,
   FC03/FC04 whitelist,                        blocks incomer_kvar)
   auto-reconnect + backoff)                         |
              \                                      /
               v                                    v
                       [MinuteAggregator]
               (minute-aligned aware ISO-8601 ts,
                non-future guard, [0, 5000] check,
                configurable negative-value policy)
                               |
                               v
                   [DurableBuffer (SQLite WAL)]
               (PRAGMA synchronous=FULL, dedup by
                gateway_id|ts_epoch + SHA-256 hash,
                partial-channel merge, backoff, FIFO cap)
                               |
                               v
                        [IngestClient]
               (POST /api/ingest, X-Api-Key header,
                1..2000 rows, HTTP 422 row isolation,
                secret redaction in errors/logs)
                               |
                               v
               [UrjaLens API  POST /api/ingest]

  Sidecar: [LocalHealthServer] (127.0.0.1 only, GET /health, /health/live, /metrics; 405 on writes)
```

### Non-negotiable safety rules enforced in code

1. **Read-only Modbus whitelist**: `gateway/edge/modbus_protocol.py` (`assert_read_only_fc`) permits only `FC03` (0x03 Read Holding Registers) and `FC04` (0x04 Read Input Registers). Any other function code (including `FC05`, `FC06`, `FC0F`, `FC10`, `FC16`, `FC17`, diagnostics `FC08`) raises `ReadOnlyViolationError` before any frame is encoded or written to a socket.
2. **Emulator write rejection**: `LocalModbusEmulator` binds strictly to loopback (`127.0.0.1` / `::1`) and returns standard Modbus Exception `0x01` (Illegal Function) for any non-read function code, incrementing `rejected_write_attempts`.
3. **No discovery or scanning**: `mapping.py` rejects wildcard/CIDR host strings (`*`, `/`). `ReadOnlyModbusClient` connects only to explicitly configured `(host, port)` endpoints and polls only explicitly configured `(unit_id, function_code, address)` register sources.
4. **No hardcoded secrets or credentials**: `INGEST_API_KEY` is supplied via environment variable or CLI flag, never stored in JSON configs, and redacted from error strings, `repr()`, and `/health` JSON output.
5. **Loopback-only local services**: Both `LocalModbusEmulator` and `LocalHealthServer` refuse non-loopback bind hosts (`0.0.0.0`, LAN IPs) via `ensure_loopback_host()`.

---

## 2. Existing UrjaLens Ingest Compatibility

`gateway/edge/ingest_client.py` and `gateway/edge/aggregator.py` match the exact contract of `api/urjalens_api/routes/ingest.py` and `api/urjalens_api/schemas.py`:

| Contract rule | Implementation in `gateway/edge/` |
|---|---|
| Endpoint | `POST <base>/api/ingest` (or `<base>/ingest` when `<base>` ends with `/api`), matching `gateway/simulate_gateway.py` |
| Authentication | `X-Api-Key` header (`401`/`403` keeps rows buffered locally and sets `health.status = "error"`, `auth_error = true`) |
| Channels (`ALL_COLUMNS`) | Exact 10 channels: `furnace`, `sand_plant`, `fettling`, `dust_collector`, `compressor`, `cooling`, `lighting`, `office`, `incomer_kw`, `incomer_kvar` |
| Timestamp (`ts`) | Timezone-aware ISO-8601 (default `Asia/Kolkata` `+05:30`), aligned to whole minutes (`second=0, microsecond=0`); future minutes are never flushed |
| Value range | Finite `int`/`float` (no `bool`, `NaN`, `Inf`) strictly in `[0, 5000]` |
| Batch size | `1..2000` rows per POST (default `60`, well below the API's 2 MiB body limit) |
| Partial rows & idempotence | Partial channel payloads preserve other channels; duplicate minutes overwrite idempotently on the API and are deduplicated locally before posting |
| HTTP 422 isolation | If a multi-row batch receives `422`, `IngestClient.drain_buffer()` retries row-by-row so valid rows succeed (`acked`) and only rejected rows move to `dead_letter` |

---

## 3. Register Mappings & Path to Real Device

### 3.1 Mapping status & verification policy

No official Schneider Electric Modbus register map PDF is bundled in this repository, and unverified register numbers from memory must never be shipped as vendor-verified. Accordingly:

- **`gateway/configs/generic_emulator_map.json`** is explicitly tagged:
  - `"mapping_status": "generic_emulator_unverified"`
  - `"verified_against_datasheet": false`
  - It models the foundry's 10 channels across multi-unit Modbus TCP unit IDs (`unit_id` 1..9, mirroring M1 incomer + M2..M9 feeders behind a Panel Server) solely for local emulation and automated testing.
- **`gateway/configs/schneider_pilot_template.json`** mirrors the candidate BOM in `docs/submission/HARDWARE_BOM_AND_INSTALLATION.md` (`PAS600-A/B/C`, `EasyLogic PM2230 METSEPM2230D`, `PowerTag Rope 2000 A A9MEM1593`, `Rope 600 A A9MEM1591`, `PowerTag F160 A9MEM1580`) with `null` placeholder addresses and `"mapping_status": "template_requires_datasheet_verification"`. `load_mapping()` refuses to run an unpopulated template until verified integer addresses are filled in.

### 3.2 Configurable mapping schema features

Each channel in a mapping JSON supports:
- `endpoint_id`, `unit_id` (`1..247`), `function_code` (`3` or `4` only)
- `address_base`: `0` (0-based PDU offset) or `1` (1-based register number, automatically converted as `pdu_address = address - address_base`)
- `data_type`: `uint16`, `int16`, `uint32_be`, `int32_be`, `uint32_word_swap`, `int32_word_swap`, `float32_be`, `float32_word_swap`, `float32_le`
- `scale` and `offset`: engineering conversion (`decoded = raw * scale + offset`, e.g., `0.001` for W to kW)
- `combine`: `"single"` (1 source) or `"sum"` (sums multiple sources, e.g., 12-pulse induction furnace `M9 + M9b -> furnace`)
- `on_negative`: `"reject"` (default) or `"clamp_zero"` (used on `incomer_kvar` when leading power factor produces negative reactive power while the current UrjaLens ingest schema enforces `[0, 5000]`)

### 3.3 Path to a real industrial device (commissioning checklist)

Follow `docs/submission/HARDWARE_BOM_AND_INSTALLATION.md` §3 with a qualified electrical integrator:

1. **Obtain official vendor documentation** for the exact firmware version installed on site:
   - Schneider Electric EasyLogic PM2230 Modbus Register List (for M1 Total Active Power and Total Reactive Power registers, unit W vs kW, and IEEE-754 word order).
   - EcoStruxure Panel Server PAS600 commissioned Modbus table export (for each paired PowerTag's virtual slave/unit ID and Total Active Power register).
2. **Copy and populate the template**:
   - Copy `gateway/configs/schneider_pilot_template.json` to a site-specific file outside version control (e.g., `/etc/urjalens/site_map.json`).
   - Replace the RFC 5737 documentation IPs (`192.0.2.11`–`13`) with the commissioned static LAN IPs of `PAS600-A/B/C` on an isolated OT VLAN.
   - Fill verified `unit_id`, `function_code` (`3` or `4`), `address_base`, `address`, `data_type`, and `scale` for every point (adding `M9b` under `furnace` with `"combine": "sum"` if the site survey confirms a 12-pulse converter).
   - Set `"mapping_status": "vendor_verified_from_official_source"`, `"verified_against_datasheet": true`, and record the exact document reference + firmware version in `"source_reference"`.
3. **Validate before connecting**:
   ```bash
   python3 -m gateway.edge.cli validate-map --config /etc/urjalens/site_map.json
   ```
4. **Provision ingest credentials and NTP**:
   - Sync the Linux edge box clock via NTP (required to align 1-minute buckets with the utility HT meter's 15/30-minute load-survey blocks).
   - Export `INGEST_API_KEY` via a root-readable systemd `EnvironmentFile` (never in JSON or shell history) and configure the pilot backend with `INGEST_PROVENANCE=measured`.
5. **Run read-only acceptance checks**:
   - Compare single-minute gateway kW against the PM2230 front-panel LCD and integrator clamp-meter readings.
   - Verify 7-day completeness (`>= 95%` of minutes per channel) and utility meter boundary reconciliation per `HARDWARE_BOM_AND_INSTALLATION.md` §1.

---

## 4. Durable Buffering, Reconnect, Deduplication & Health

- **SQLite WAL buffer (`gateway/edge/buffer.py`)**: Uses `PRAGMA journal_mode=WAL` and `PRAGMA synchronous=FULL`. Enqueued minutes survive backend outages and edge box power cycles/restarts, draining chronologically (`ts_epoch ASC`) once connectivity returns. Bounded by `max_pending_rows` (FIFO eviction protects small SD/eMMC storage) and `max_acked_rows`.
- **Deterministic deduplication**: Keyed by `f"{gateway_id}|{ts_epoch}"` (timezone-offset invariant) plus a SHA-256 hash of canonical channel values. Identical re-polls or retries are skipped (`action="duplicate"`, counted in `dedup_skipped`). Partial-channel updates for the same minute merge cleanly (`action="merged"`).
- **Auto-reconnect & exponential backoff**: Both `ReadOnlyModbusClient` (meter TCP sockets) and `DurableBuffer` (HTTP ingest retries) use bounded exponential backoff with jitter (`BackoffPolicy`). A single dropped TCP socket triggers a clean transparent reconnect; sustained outages enter backoff without busy-looping.
- **Local health endpoint (`gateway/edge/health.py`)**:
  - `GET http://127.0.0.1:<port>/health` — full JSON status (`status`: `"ok" | "degraded" | "error"`, HTTP `200` for `ok`/`degraded`, `503` for `error`), meter poll/reconnect counters, ingest reachability, SQLite buffer depth, and validation/clamping counters.
  - `GET /health/live` — lightweight liveness probe (`{"status": "ok", "read_only": true}`).
  - `GET /metrics` — flat JSON counter snapshot.
  - Non-GET methods return HTTP `405 Method Not Allowed`.

---

## 5. Optional Safe Low-Voltage Lab Proof (ESP32 + INA219)

For low-cost physical bench validation before industrial switchgear commissioning, `gateway/lab_esp32_ina219/` provides a passive extra-low-voltage DC sensor proof that feeds the exact same `MinuteAggregator -> DurableBuffer -> IngestClient` pipeline.

### Electrical Safety Boundaries (Mandatory)

- **EXTRA-LOW VOLTAGE DC ONLY**: Connect the INA219 only to isolated low-voltage DC bench supplies and loads (recommended `<= 12 V DC` or `5 V` USB loads, e.g., resistive load, small DC fan, or LED strip; INA219 absolute maximum bus voltage is `26 V DC` and typical `0.1 ohm` breakout current limit is `3.2 A`).
- **NEVER connect an ESP32 or INA219 to 230 V / 415 V AC mains or any industrial panel.**
- **Read-only firmware**: `gateway/lab_esp32_ina219/esp32_ina219_readonly.ino` reads only the INA219 I2C registers and prints `urjalens.lab.ina219.v1` NDJSON over USB Serial (`115200` baud). It contains no Wi-Fi credentials, no network stack, and no relay/GPIO actuation.

### Files & Adapter Behavior

- **Firmware**: `gateway/lab_esp32_ina219/esp32_ina219_readonly.ino` (ESP32 `SDA=GPIO21`, `SCL=GPIO22`, `Adafruit_INA219` library).
- **Adapter**: `gateway/edge/esp32_ina219.py` (`INA219Adapter`, `parse_ina219_line`). Rejects `overflow: true`, `bus_v > 26 V`, negative current/power, non-finite values, and frames where `power_mw` disagrees with `bus_v * current_ma`. Explicitly refuses mapping to AC reactive power (`incomer_kvar`).
- **Hardware-free replay fixture**: `gateway/lab_esp32_ina219/sample_frames.ndjson` (5 valid 5 V / 12 V DC bench frames across 2 minutes).
- **Optional bench scaling**: `bench_scale_factor` defaults to `1.0` (true DC kW). Setting a larger explicit scale factor in a lab demonstration is purely synthetic scaling to visualize a bench load against foundry-scale dashboard axes and must never be reported as industrial AC measurement.

### Lab Proof Limitations

1. **DC active power only**: An INA219 cannot measure AC RMS voltage/current, power factor (PF), reactive power (`incomer_kvar`), phase imbalance, or harmonic distortion (THD).
2. **Low-power resolution & shunt tolerance**: Off-the-shelf `0.1 ohm` INA219 breakouts have ~1–5% shunt tolerance and internal power-LSB quantization error at very small currents.
3. **No galvanic isolation**: USB serial shares ground with the host computer; never connect across unisolated or floating high-voltage rails.
4. **Serial reading requires optional `pyserial`**: Hardware-free NDJSON file/stdin replay and all automated tests require zero external packages; reading a live USB-attached ESP32 uses `open_optional_serial_lines()` only if `pyserial` is installed locally.

---

## 6. Reproducible Commands (Linux VM)

Run all commands from the `urjalens/` repository root.

### 6.1 Run the full automated test suite (stdlib-only, zero dependencies)

```bash
python3 -m unittest discover -s gateway/tests -v
```

### 6.2 Run with pytest inside the repository virtualenv (also executes real FastAPI `/api/ingest` integration)

```bash
.venv/bin/pytest gateway/tests -v
```

### 6.3 Run the reproducible local end-to-end demo

```bash
python3 gateway/demo.py
```

Or via the CLI entrypoint with a JSON report saved to a temp artifact path:

```bash
python3 -m gateway.edge.cli demo --json-out /tmp/urjalens_edge_demo_report.json
```

### 6.4 Validate mapping files

```bash
# Generic emulator map -> exits 0 with mapping_status="generic_emulator_unverified"
python3 -m gateway.edge.cli validate-map --config gateway/configs/generic_emulator_map.json

# Unpopulated Schneider template -> exits 2 (safety check blocking placeholder addresses)
python3 -m gateway.edge.cli validate-map --config gateway/configs/schneider_pilot_template.json
```

### 6.5 Replay the ESP32/INA219 low-voltage fixture (hardware-free)

```bash
python3 -m gateway.edge.cli ina219-replay \
  --input gateway/lab_esp32_ina219/sample_frames.ndjson \
  --channel office \
  --db /tmp/urjalens_ina219_buffer.sqlite
```

### 6.6 Run emulator + edge gateway against a local UrjaLens API server (two terminals)

Terminal 1 — start local read-only Modbus TCP emulator:

```bash
python3 -m gateway.edge.cli emulator \
  --config gateway/configs/generic_emulator_map.json \
  --host 127.0.0.1 --port 15020
```

Terminal 2 — start read-only edge gateway targeting a local UrjaLens API (with `INGEST_API_KEY` set on both server and gateway):

```bash
export INGEST_API_KEY="your-local-key"
python3 -m gateway.edge.cli run \
  --config gateway/configs/generic_emulator_map.json \
  --url http://127.0.0.1:7860 \
  --db /tmp/urjalens_edge_buffer.sqlite \
  --health-host 127.0.0.1 --health-port 18080
```

Inspect local health (in a third terminal):

```bash
curl -s http://127.0.0.1:18080/health | python3 -m json.tool
```

---

## 7. Known Limitations & Open Items

1. **Generic emulator mapping only**: Real Schneider PM2230 / PAS600 / PowerTag register addresses are intentionally omitted until verified against official vendor register lists for the commissioned site firmware.
2. **Leading reactive power (`incomer_kvar < 0`)**: The existing UrjaLens ingest API enforces `0 <= value <= 5000` on every channel (`api/urjalens_api/schemas.py`). When `on_negative: "clamp_zero"` is configured on `incomer_kvar`, leading reactive power is clamped to `0.0` and counted under `validation.clamped_values` rather than failing the batch. Supporting signed kvar requires a backend schema change outside `gateway/**`.
3. **Additional meter diagnostics (PF, THD, cumulative kWh)**: Not yet part of the 10-channel `POST /api/ingest` schema; kept as an open item matching `HARDWARE_BOM_AND_INSTALLATION.md` §3.3.
4. **Modbus TCP transport security**: Standard Modbus TCP (port 502) is unencrypted. In field pilots, the edge gateway and Panel Servers must sit on a physically or VLAN-isolated OT network with no direct internet exposure; only outbound HTTPS (`POST /api/ingest`) leaves the edge box.
5. **Existing simulator retained**: `gateway/simulate_gateway.py` remains available for deterministic digital-twin replay and still uses `httpx` and `pandas` from the repo virtualenv.
