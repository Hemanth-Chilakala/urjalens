"""Tests for the safe low-voltage ESP32 + INA219 lab adapter."""

from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.aggregator import MinuteAggregator
from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import IST
from gateway.edge.esp32_ina219 import (
    INA219Adapter,
    INA219ValidationError,
    parse_ina219_line,
)
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mock_ingest import StrictMockIngestServer

FIXTURE = REPO_ROOT / "gateway" / "lab_esp32_ina219" / "sample_frames.ndjson"


class TestESP32INA219Adapter(unittest.TestCase):
    def test_parse_valid_frame_and_kw_conversion(self) -> None:
        line = json.dumps(
            {
                "schema": "urjalens.lab.ina219.v1",
                "device_id": "lab-esp32-01",
                "seq": 1,
                "ts": "2026-11-28T19:50:10+05:30",
                "bus_v": 12.0,
                "shunt_mv": 50.0,
                "current_ma": 500.0,
                "power_mw": 6000.0,
                "overflow": False,
            }
        )
        frame = parse_ina219_line(line)
        self.assertAlmostEqual(frame.to_kw(1.0), 0.006, places=6)
        self.assertAlmostEqual(frame.to_kw(1000.0), 6.0, places=6)

    def test_safety_and_schema_rejections(self) -> None:
        base = {
            "schema": "urjalens.lab.ina219.v1",
            "device_id": "lab-esp32-01",
            "seq": 1,
            "bus_v": 5.0,
            "shunt_mv": 10.0,
            "current_ma": 100.0,
            "power_mw": 500.0,
            "overflow": False,
        }
        bad_variants = [
            {**base, "overflow": True},                 # sensor overflow
            {**base, "bus_v": 30.0, "power_mw": 3000.0}, # exceeds 26 V INA219 rating
            {**base, "current_ma": -5.0},               # negative current
            {**base, "power_mw": 5000.0},               # disagrees with V*I
            {**base, "schema": "other.v1"},             # wrong schema
            {**base, "ts": "2026-11-28T19:50:10"},      # naive timestamp
        ]
        for variant in bad_variants:
            with self.assertRaises(INA219ValidationError):
                parse_ina219_line(json.dumps(variant))

        with self.assertRaises(ValueError):
            INA219Adapter(target_channel="incomer_kvar")

    def test_replay_fixture_to_durable_buffer_and_ingest(self) -> None:
        agg = MinuteAggregator(tz=IST)
        adapter = INA219Adapter(target_channel="office", bench_scale_factor=100.0)
        frames = adapter.ingest_file(FIXTURE, agg)
        self.assertEqual(len(frames), 5)
        self.assertEqual(adapter.frames_rejected, 0)

        rows = agg.flush_up_to(datetime(2026, 11, 28, 19, 52, 0, tzinfo=IST), include_current=True)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["ts"], "2026-11-28T19:50:00+05:30")
        self.assertEqual(rows[1]["ts"], "2026-11-28T19:51:00+05:30")

        with StrictMockIngestServer(api_key="lab-key") as server, DurableBuffer(":memory:") as buf:
            for row in rows:
                buf.enqueue("urjalens-lab-ina219-01", row)
            client = IngestClient(server.base_url, api_key="lab-key")
            outcome = client.drain_buffer(buf, gateway_id="urjalens-lab-ina219-01")
            self.assertTrue(outcome.ok)
            self.assertEqual(outcome.accepted, 2)
            self.assertEqual(len(server.stored_readings_sorted()), 2)


if __name__ == "__main__":
    unittest.main()
