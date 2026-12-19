"""Command-line interface for the UrjaLens 2.0 read-only edge gateway.

Subcommands:
- ``validate-map``: Validate a JSON register mapping file and report provenance.
- ``emulator``: Start the isolated loopback-only read-only Modbus TCP meter emulator.
- ``run``: Run the read-only edge gateway against explicitly configured Modbus TCP endpoints.
- ``ina219-replay``: Replay a low-voltage ESP32/INA219 NDJSON file through the durable buffer.
- ``demo``: Run the reproducible local end-to-end demonstration (no external network required).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import time

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.aggregator import MinuteAggregator
from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import resolve_timezone
from gateway.edge.esp32_ina219 import INA219Adapter
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mapping import MappingConfigError, load_mapping
from gateway.edge.modbus_emulator import FoundryLoadProfile, LocalModbusEmulator
from gateway.edge.runner import EdgeGateway

DEFAULT_MAP = REPO_ROOT / "gateway" / "configs" / "generic_emulator_map.json"
DEFAULT_INA219_FIXTURE = REPO_ROOT / "gateway" / "lab_esp32_ina219" / "sample_frames.ndjson"


def _cmd_validate_map(args: argparse.Namespace) -> int:
    try:
        mapping = load_mapping(args.config)
    except MappingConfigError as exc:
        print(f"INVALID MAPPING: {exc}", file=sys.stderr)
        return 2
    summary = {
        "valid": True,
        "name": mapping.name,
        "gateway_id": mapping.gateway_id,
        "mapping_status": mapping.mapping_status,
        "verified_against_datasheet": mapping.verified_against_datasheet,
        "source_reference": mapping.source_reference,
        "endpoints": [
            {"id": ep.id, "host": ep.host, "port": ep.port}
            for ep in mapping.endpoints.values()
        ],
        "channels": [
            {
                "channel": ch.channel,
                "combine": ch.combine,
                "on_negative": ch.on_negative,
                "sources": len(ch.sources),
            }
            for ch in mapping.channels
        ],
    }
    print(json.dumps(summary, indent=2))
    return 0


def _cmd_emulator(args: argparse.Namespace) -> int:
    mapping = load_mapping(args.config)
    profile = FoundryLoadProfile()
    emu = LocalModbusEmulator(host=args.host, port=args.port, mapping=mapping)
    bound_port = emu.start()
    print(
        f"UrjaLens read-only Modbus TCP emulator listening on {emu.host}:{bound_port} "
        f"(mapping={mapping.name!r}, status={mapping.mapping_status})",
        flush=True,
    )
    step = 0
    try:
        while True:
            time.sleep(args.step_seconds)
            step += 1
            tz = resolve_timezone(mapping.timezone)
            now = datetime.now(timezone.utc).astimezone(tz)
            emu.update_channels(profile.sample(step=step, ts=now))
    except KeyboardInterrupt:
        print("\nStopping emulator...", flush=True)
    finally:
        emu.stop()
    return 0


def _cmd_run(args: argparse.Namespace) -> int:
    api_key = args.key or os.getenv("INGEST_API_KEY", "")
    if not api_key:
        print("Error: provide --key or set INGEST_API_KEY in the environment.", file=sys.stderr)
        return 2
    mapping = load_mapping(args.config)
    if args.gateway_id:
        from dataclasses import replace

        mapping = replace(mapping, gateway_id=args.gateway_id)
    if args.poll_interval is not None:
        from dataclasses import replace

        mapping = replace(mapping, poll_interval_s=args.poll_interval)

    with DurableBuffer(args.db) as buf:
        client = IngestClient(base_url=args.url, api_key=api_key, timeout_s=args.timeout)
        gw = EdgeGateway(
            mapping=mapping,
            buffer=buf,
            ingest_client=client,
            health_host=args.health_host,
            health_port=args.health_port,
        )
        bound = gw.start_health_server()
        if bound is not None:
            print(
                f"Local read-only health server on http://{args.health_host}:{bound}/health",
                flush=True,
            )
        print(
            f"Starting read-only EdgeGateway id={mapping.gateway_id!r} "
            f"-> {client.endpoint} (db={args.db})",
            flush=True,
        )
        gw.run_forever(max_cycles=args.max_cycles)
    return 0


def _cmd_ina219_replay(args: argparse.Namespace) -> int:
    tz = resolve_timezone(args.timezone)
    agg = MinuteAggregator(tz=tz)
    adapter = INA219Adapter(
        target_channel=args.channel,
        bench_scale_factor=args.scale,
        max_bus_v=args.max_bus_v,
    )
    frames = adapter.ingest_file(args.input, agg)
    now = datetime.now(timezone.utc).astimezone(tz)
    if frames and frames[-1].ts is not None:
        now = frames[-1].ts.astimezone(tz)
    rows = agg.flush_up_to(now, include_current=True)

    delivered = 0
    with DurableBuffer(args.db) as buf:
        actions = [buf.enqueue(args.gateway_id, row).action for row in rows]
        if args.url:
            api_key = args.key or os.getenv("INGEST_API_KEY", "")
            if not api_key:
                print("Error: --url requires --key or INGEST_API_KEY", file=sys.stderr)
                return 2
            client = IngestClient(base_url=args.url, api_key=api_key)
            outcome = client.drain_buffer(buf, gateway_id=args.gateway_id)
            delivered = outcome.accepted if outcome.ok else 0
        summary = {
            "frames_ok": adapter.frames_ok,
            "frames_rejected": adapter.frames_rejected,
            "minutes_flushed": len(rows),
            "buffer_actions": actions,
            "delivered": delivered,
            "buffer_stats": buf.stats(),
            "rows": rows,
        }
    print(json.dumps(summary, indent=2))
    return 0


def _cmd_demo(args: argparse.Namespace) -> int:
    from gateway.demo import run_demo

    report = run_demo(
        ingest_url=args.ingest_url,
        api_key=args.key or os.getenv("INGEST_API_KEY"),
        work_dir=args.work_dir,
        json_out=args.json_out,
    )
    return 0 if report.get("all_checks_passed") else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python3 -m gateway.edge.cli",
        description="UrjaLens 2.0 read-only edge gateway and lab integration CLI.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate-map", help="Validate a Modbus register mapping JSON file")
    p_val.add_argument("--config", default=str(DEFAULT_MAP), help="Path to mapping JSON")
    p_val.set_defaults(func=_cmd_validate_map)

    p_emu = sub.add_parser("emulator", help="Run loopback-only read-only Modbus TCP emulator")
    p_emu.add_argument("--config", default=str(DEFAULT_MAP), help="Path to mapping JSON")
    p_emu.add_argument("--host", default="127.0.0.1", help="Loopback bind host (default 127.0.0.1)")
    p_emu.add_argument("--port", type=int, default=15020, help="TCP port (default 15020)")
    p_emu.add_argument("--step-seconds", type=float, default=5.0, help="Load profile step interval")
    p_emu.set_defaults(func=_cmd_emulator)

    p_run = sub.add_parser("run", help="Run read-only edge gateway polling & store-and-forward loop")
    p_run.add_argument("--config", default=str(DEFAULT_MAP), help="Path to mapping JSON")
    p_run.add_argument("--url", default="http://127.0.0.1:7860", help="UrjaLens API base URL")
    p_run.add_argument("--key", default=None, help="Ingest API key (or set INGEST_API_KEY env var)")
    p_run.add_argument("--db", default="./gateway_buffer.sqlite", help="SQLite WAL buffer path")
    p_run.add_argument("--gateway-id", default=None, help="Override gateway_id from mapping")
    p_run.add_argument("--poll-interval", type=float, default=None, help="Override poll interval (s)")
    p_run.add_argument("--timeout", type=float, default=10.0, help="HTTP ingest timeout (s)")
    p_run.add_argument("--health-host", default="127.0.0.1", help="Loopback health server host")
    p_run.add_argument("--health-port", type=int, default=18080, help="Local health port")
    p_run.add_argument("--max-cycles", type=int, default=None, help="Stop after N poll cycles")
    p_run.set_defaults(func=_cmd_run)

    p_ina = sub.add_parser(
        "ina219-replay",
        help="Replay low-voltage ESP32/INA219 NDJSON frames into the durable buffer",
    )
    p_ina.add_argument("--input", default=str(DEFAULT_INA219_FIXTURE), help="Path to NDJSON file")
    p_ina.add_argument("--channel", default="office", help="Target UrjaLens active-power channel")
    p_ina.add_argument("--scale", type=float, default=1.0, help="Explicit lab bench scale factor")
    p_ina.add_argument("--max-bus-v", type=float, default=26.0, help="Safety max bus voltage (V)")
    p_ina.add_argument("--gateway-id", default="urjalens-lab-ina219-01", help="Gateway identifier")
    p_ina.add_argument("--timezone", default="Asia/Kolkata", help="Timezone for minute alignment")
    p_ina.add_argument("--db", default="./ina219_buffer.sqlite", help="SQLite WAL buffer path")
    p_ina.add_argument("--url", default=None, help="Optional UrjaLens API base URL to drain into")
    p_ina.add_argument("--key", default=None, help="Ingest API key (or INGEST_API_KEY env var)")
    p_ina.set_defaults(func=_cmd_ina219_replay)

    p_demo = sub.add_parser("demo", help="Run reproducible local end-to-end demo")
    p_demo.add_argument("--ingest-url", default=None, help="Optional real UrjaLens API base URL")
    p_demo.add_argument("--key", default=None, help="Ingest API key for --ingest-url")
    p_demo.add_argument("--work-dir", default=None, help="Optional temp directory for demo SQLite")
    p_demo.add_argument("--json-out", default=None, help="Optional path to write JSON report")
    p_demo.set_defaults(func=_cmd_demo)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
