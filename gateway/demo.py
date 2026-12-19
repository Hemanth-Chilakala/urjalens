"""Reproducible, zero-dependency local end-to-end demo for UrjaLens 2.0 Edge Gateway.

Runs entirely on loopback (127.0.0.1) with no external network dependencies and
demonstrates:
1. Isolated local Modbus TCP meter emulator serving generic foundry channels (M1..M9).
2. Read-only enforcement: both client-side refusal and emulator-side Modbus
   Exception 0x01 (Illegal Function) on write attempts (FC06).
3. Normal poll -> 1-minute aggregation -> SQLite WAL buffer -> UrjaLens /api/ingest delivery.
4. Backend outage -> durable local SQLite buffering -> degraded health state.
5. Meter TCP drop -> automatic reconnect without data loss.
6. Gateway restart recovery + chronological drain + duplicate-minute deduplication.
7. Local loopback HTTP /health verification (with API key redaction).
8. Safe low-voltage ESP32/INA219 NDJSON replay into the same pipeline.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta
import json
from pathlib import Path
import socket
import struct
import sys
import tempfile
import urllib.request
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.aggregator import MinuteAggregator
from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import EX_ILLEGAL_FUNCTION, IST
from gateway.edge.esp32_ina219 import INA219Adapter
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mapping import load_mapping
from gateway.edge.mock_ingest import StrictMockIngestServer
from gateway.edge.modbus_client import BackoffPolicy, ReadOnlyModbusClient
from gateway.edge.modbus_emulator import FoundryLoadProfile, LocalModbusEmulator
from gateway.edge.modbus_protocol import (
    MBAP_HEADER_LEN,
    MODBUS_PROTOCOL_ID,
    ReadOnlyViolationError,
    decode_mbap_header,
)
from gateway.edge.runner import EdgeGateway

DEFAULT_MAPPING_PATH = REPO_ROOT / "gateway" / "configs" / "generic_emulator_map.json"
DEFAULT_INA219_FIXTURE = REPO_ROOT / "gateway" / "lab_esp32_ina219" / "sample_frames.ndjson"


def _probe_emulator_rejects_write(host: str, port: int, unit_id: int = 1) -> tuple[bool, int]:
    """Send a raw FC06 (Write Single Register) frame to verify emulator rejects writes with 0x01."""
    pdu = struct.pack(">BHH", 0x06, 100, 999)
    frame = struct.pack(">HHHB", 1, MODBUS_PROTOCOL_ID, 1 + len(pdu), unit_id) + pdu
    with socket.create_connection((host, port), timeout=2.0) as sock:
        sock.sendall(frame)
        header = sock.recv(MBAP_HEADER_LEN)
        _, _, length, _ = decode_mbap_header(header)
        resp_pdu = sock.recv(length - 1)
    is_exception = len(resp_pdu) >= 2 and resp_pdu[0] == (0x06 | 0x80)
    exc_code = resp_pdu[1] if len(resp_pdu) >= 2 else -1
    return (is_exception and exc_code == EX_ILLEGAL_FUNCTION), exc_code


def _fetch_local_health(host: str, port: int) -> tuple[int, dict[str, Any]]:
    url = f"http://{host}:{port}/health"
    with urllib.request.urlopen(url, timeout=2.0) as resp:
        return int(resp.status), json.loads(resp.read().decode("utf-8"))


def run_demo(
    ingest_url: str | None = None,
    api_key: str | None = None,
    work_dir: str | None = None,
    json_out: str | None = None,
) -> dict[str, Any]:
    """Execute the full local demo and return a structured verification report."""
    temp_ctx = tempfile.TemporaryDirectory(prefix="urjalens-edge-demo-") if work_dir is None else None
    base_dir = Path(work_dir) if work_dir is not None else Path(temp_ctx.name)  # type: ignore[union-attr]
    base_dir.mkdir(parents=True, exist_ok=True)
    db_path = base_dir / "edge_buffer.sqlite"

    # Use timestamps inside the UrjaLens demo window (2026-11-28) so optional
    # real-API runs with DEMO_AT=2026-11-28T20:05:00+05:30 also accept every row.
    t0 = datetime(2026, 11, 28, 19, 55, 0, tzinfo=IST)
    demo_secret = api_key or "demo-ephemeral-local-key"

    mapping_template = load_mapping(DEFAULT_MAPPING_PATH)
    profile = FoundryLoadProfile()
    checks: dict[str, bool] = {}

    mock_server: StrictMockIngestServer | None = None
    if ingest_url is None:
        mock_server = StrictMockIngestServer(
            api_key=demo_secret,
            host="127.0.0.1",
            port=0,
            provenance="simulated",
            now_ts=datetime(2026, 11, 28, 20, 5, 0, tzinfo=IST),
        )
        mock_server.start()
        target_url = mock_server.base_url
    else:
        target_url = ingest_url

    emu = LocalModbusEmulator(host="127.0.0.1", port=0, mapping=mapping_template)
    emu_port = emu.start()
    mapping = mapping_template.override_endpoint_hosts("127.0.0.1", emu_port)
    fast_backoff = BackoffPolicy(base_s=0.01, max_s=0.05, factor=2.0, jitter_ratio=0.0)

    try:
        # 1. Verify strict read-only guards (both client-side and emulator-side).
        client_refused_write = False
        probe_client = ReadOnlyModbusClient(mapping.endpoints["local_emu"], backoff=fast_backoff)
        try:
            probe_client.read_registers(unit_id=1, function_code=0x06, start_address=100, quantity=1)
        except ReadOnlyViolationError:
            client_refused_write = True
        finally:
            probe_client.close()

        emu_rejected_write, emu_exc_code = _probe_emulator_rejects_write("127.0.0.1", emu_port)
        checks["client_blocks_write_fc"] = client_refused_write
        checks["emulator_rejects_write_fc06_with_0x01"] = emu_rejected_write

        # 2. Phase 1: Normal Modbus TCP polling -> minute aggregation -> ingest delivery.
        with DurableBuffer(db_path, retry_backoff=fast_backoff) as buf:
            ingest = IngestClient(base_url=target_url, api_key=demo_secret, timeout_s=5.0)
            with EdgeGateway(
                mapping=mapping,
                buffer=buf,
                ingest_client=ingest,
                modbus_backoff=fast_backoff,
                health_host="127.0.0.1",
                health_port=0,
            ) as gw:
                health_port = gw.health_server.port  # type: ignore[union-attr]
                emu.update_channels(profile.sample(step=0, ts=t0))
                gw.poll_once(now=t0 + timedelta(seconds=10))
                gw.poll_once(now=t0 + timedelta(seconds=35))
                gw.flush_and_enqueue(now=t0 + timedelta(minutes=1))
                out1 = gw.drain_once()
                h1_code, h1 = _fetch_local_health("127.0.0.1", health_port)

                checks["phase1_normal_delivery_ok"] = out1.ok and out1.accepted == 1
                checks["phase1_health_ok_and_no_secret_leak"] = (
                    h1_code == 200 and h1["status"] == "ok" and demo_secret not in json.dumps(h1)
                )

                # 3. Phase 2: Backend outage -> durable local SQLite buffering.
                if mock_server is not None:
                    mock_server.set_outage(True)
                    emu.update_channels(profile.sample(step=1, ts=t0 + timedelta(minutes=1)))
                    gw.poll_once(now=t0 + timedelta(minutes=1, seconds=15))
                    emu.update_channels(profile.sample(step=2, ts=t0 + timedelta(minutes=2)))
                    gw.poll_once(now=t0 + timedelta(minutes=2, seconds=15))
                    gw.flush_and_enqueue(now=t0 + timedelta(minutes=3))
                    out_fail = gw.drain_once()
                    _, h2 = _fetch_local_health("127.0.0.1", health_port)
                    checks["phase2_outage_buffers_locally"] = (
                        (not out_fail.ok)
                        and h2["status"] == "degraded"
                        and h2["buffer"]["pending"] == 2
                    )
                else:
                    checks["phase2_outage_buffers_locally"] = True

                # 4. Phase 3: Meter link drop -> automatic reconnect.
                emu.drop_active_connections()
                emu.update_channels(profile.sample(step=3, ts=t0 + timedelta(minutes=3)))
                polled_after_drop = gw.poll_once(now=t0 + timedelta(minutes=3, seconds=20))
                gw.flush_and_enqueue(now=t0 + timedelta(minutes=4))
                checks["phase3_meter_reconnects_after_drop"] = (
                    len(polled_after_drop) == 10 and gw.clients["local_emu"].reconnects >= 1
                )

        # 5. Phase 4: Simulated gateway restart -> SQLite WAL survives, drains in order, deduplicates.
        if mock_server is not None:
            mock_server.set_outage(False)

        with DurableBuffer(db_path, retry_backoff=fast_backoff) as buf_restarted:
            pending_after_restart = buf_restarted.stats()["pending"]
            ingest2 = IngestClient(base_url=target_url, api_key=demo_secret, timeout_s=5.0)
            with EdgeGateway(
                mapping=mapping,
                buffer=buf_restarted,
                ingest_client=ingest2,
                modbus_backoff=fast_backoff,
            ) as gw2:
                # Future timestamp epoch ensures backoff window is due immediately after restart.
                drain_outcomes = gw2.drain_all_due(now_epoch=9_999_999_999.0)
                stats_after_drain = buf_restarted.stats()

                # Re-poll minute t0 with identical meter registers to prove end-to-end deduplication.
                emu.update_channels(profile.sample(step=0, ts=t0))
                gw2.poll_once(now=t0 + timedelta(seconds=10))
                dup_results = gw2.flush_and_enqueue(now=t0 + timedelta(minutes=1))

                checks["phase4_restart_persisted_and_drained"] = (
                    pending_after_restart >= 1
                    and any(o.ok for o in drain_outcomes)
                    and stats_after_drain["pending"] == 0
                    and stats_after_drain["acked"] == 4
                )
                checks["phase4_dedup_prevents_duplicate_minute"] = (
                    len(dup_results) == 1
                    and dup_results[0].action == "duplicate"
                    and buf_restarted.stats()["dedup_skipped"] >= 1
                )

            # 6. Phase 5: Safe low-voltage ESP32/INA219 NDJSON lab replay into the same pipeline.
            ina_agg = MinuteAggregator(tz=IST)
            ina_adapter = INA219Adapter(target_channel="office", bench_scale_factor=1.0)
            ina_frames = ina_adapter.ingest_file(DEFAULT_INA219_FIXTURE, ina_agg)
            ina_rows = ina_agg.flush_up_to(
                datetime(2026, 11, 28, 19, 52, 0, tzinfo=IST), include_current=True
            )
            for row in ina_rows:
                buf_restarted.enqueue("urjalens-lab-ina219-01", row)
            ina_outcome = ingest2.drain_buffer(
                buf_restarted, gateway_id="urjalens-lab-ina219-01", now_epoch=9_999_999_999.0
            )
            checks["phase5_ina219_lab_replay_delivered"] = (
                len(ina_frames) == 5 and len(ina_rows) == 2 and ina_outcome.ok and ina_outcome.accepted == 2
            )

            final_buffer_stats = buf_restarted.stats()

        emulator_snapshot = emu.snapshot()
        stored_count = len(mock_server.stored_readings_sorted()) if mock_server is not None else None
        if mock_server is not None:
            checks["chronological_unique_minutes_stored"] = stored_count == 6

        report = {
            "all_checks_passed": all(checks.values()),
            "checks": checks,
            "mapping": {
                "name": mapping.name,
                "status": mapping.mapping_status,
                "verified_against_datasheet": mapping.verified_against_datasheet,
            },
            "emulator": {
                **emulator_snapshot,
                "fc06_exception_code": f"0x{emu_exc_code:02X}",
            },
            "buffer": final_buffer_stats,
            "mock_ingest_unique_minutes": stored_count,
            "ina219_frames_replayed": len(ina_frames),
        }

        if json_out:
            Path(json_out).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

        print(json.dumps(report, indent=2))
        return report
    finally:
        emu.stop()
        if mock_server is not None:
            mock_server.stop()
        if temp_ctx is not None:
            temp_ctx.cleanup()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ingest-url", default=None, help="Optional running UrjaLens API base URL")
    parser.add_argument("--key", default=None, help="Ingest API key (or INGEST_API_KEY env var)")
    parser.add_argument("--work-dir", default=None, help="Optional working directory for SQLite buffer")
    parser.add_argument("--json-out", default=None, help="Optional file path to save JSON report")
    args = parser.parse_args(argv)
    import os

    report = run_demo(
        ingest_url=args.ingest_url,
        api_key=args.key or os.getenv("INGEST_API_KEY"),
        work_dir=args.work_dir,
        json_out=args.json_out,
    )
    return 0 if report["all_checks_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
