# UrjaLens Gateways

This folder contains both:

1. **Legacy twin simulator** (`gateway/simulate_gateway.py`) — retained unchanged for replaying deterministic digital-twin rows.
2. **UrjaLens 2.0 read-only edge gateway & lab integration** (`gateway/edge/`, `gateway/demo.py`, `gateway/configs/`, `gateway/lab_esp32_ina219/`, `gateway/tests/`) — pure Python standard-library Modbus TCP emulator/client, durable SQLite WAL buffering, reconnect/deduplication, local health server, and optional safe low-voltage ESP32/INA219 lab adapter.

Full documentation, safety boundaries, commissioning path, and limitations: [`docs/EDGE_LAB.md`](../docs/EDGE_LAB.md).

---

## UrjaLens 2.0 Edge Gateway Quickstart (Linux, zero external dependencies)

Run from the repository root:

```sh
# 1. Run automated unit & end-to-end tests (stdlib only)
python3 -m unittest discover -s gateway/tests -v

# 2. Or run with pytest in the repo venv (includes real FastAPI /api/ingest integration test)
.venv/bin/pytest gateway/tests -v

# 3. Run the reproducible local end-to-end demo (emulator, write-rejection, outage buffering, reconnect, dedup, INA219 replay)
python3 gateway/demo.py

# 4. Validate a register mapping file
python3 -m gateway.edge.cli validate-map --config gateway/configs/generic_emulator_map.json
```

---

## Legacy Gateway Simulator (`simulate_gateway.py`)

From the repository root (Git Bash):

```sh
export INGEST_API_KEY=your-local-key
.venv/Scripts/python gateway/simulate_gateway.py --url http://localhost:7860 --speed 60
```

`--speed` is seconds between samples; `--from '2026-11-02T06:00:00+05:30'`
starts historical catch-up. Future minutes are never posted. Failed deliveries
retry the same minute. Each minute is a wide ten-channel payload; repeated
delivery overwrites that minute idempotently. The server must use the same key.
The simulator rebuilds its deterministic twin at IST midnight.

Hardware gateways can send the same JSON with `gateway_id`, `readings` and an
`X-Api-Key` header. The API accepts 1–2,000 minute-aligned rows, validates every
channel and rejects future rows. Partial channel rows preserve other channels.
Ingest is disabled when the server has no `INGEST_API_KEY`.
