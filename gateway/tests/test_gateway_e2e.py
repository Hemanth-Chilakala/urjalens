"""End-to-end tests for EdgeGateway: polling, outage buffering, reconnect, health, 422 isolation, demo."""

from __future__ import annotations

from datetime import datetime, timedelta
import json
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
import urllib.request

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.demo import run_demo
from gateway.edge.aggregator import MinuteAggregator
from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import IST
from gateway.edge.health import LocalHealthServer
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mapping import load_mapping
from gateway.edge.mock_ingest import StrictMockIngestServer
from gateway.edge.modbus_client import BackoffPolicy
from gateway.edge.modbus_emulator import FoundryLoadProfile, LocalModbusEmulator
from gateway.edge.runner import EdgeGateway

GENERIC_MAP = REPO_ROOT / "gateway" / "configs" / "generic_emulator_map.json"


class TestGatewayEndToEnd(unittest.TestCase):
    def test_aggregator_never_emits_future_and_enforces_negative_policy(self) -> None:
        agg = MinuteAggregator(tz=IST, negative_policies={"incomer_kvar": "clamp_zero", "furnace": "reject"})
        t0 = datetime(2026, 11, 28, 14, 0, 10, tzinfo=IST)
        t_future = datetime(2026, 11, 28, 14, 5, 10, tzinfo=IST)
        accepted = agg.add_sample(
            t0, {"incomer_kvar": -15.0, "furnace": -5.0, "office": 10.0, "lighting": 6000.0}
        )
        self.assertEqual(accepted, {"incomer_kvar": 0.0, "office": 10.0})
        agg.add_sample(t_future, {"office": 12.0})

        rows = agg.flush_closed(datetime(2026, 11, 28, 14, 1, 0, tzinfo=IST))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["ts"], "2026-11-28T14:00:00+05:30")
        self.assertEqual(rows[0]["incomer_kvar"], 0.0)
        self.assertEqual(agg.stats()["clamped_values"], 1)
        self.assertEqual(agg.stats()["rejected_values"], 2)
        # Future bucket remains un-emitted.
        self.assertEqual(agg.pending_buckets(), 1)

    def test_outage_restart_auth_error_and_422_row_isolation(self) -> None:
        t0 = datetime(2026, 11, 28, 19, 50, 0, tzinfo=IST)
        secret = "super-secret-edge-key-999"
        fast = BackoffPolicy(base_s=0.01, max_s=0.05, factor=2.0, jitter_ratio=0.0)
        mapping_tpl = load_mapping(GENERIC_MAP)
        profile = FoundryLoadProfile()

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "gw.sqlite"
            with (
                LocalModbusEmulator(host="127.0.0.1", port=0, mapping=mapping_tpl) as emu,
                StrictMockIngestServer(
                    api_key=secret,
                    host="127.0.0.1",
                    port=0,
                    min_ts=t0,
                    now_ts=t0 + timedelta(minutes=10),
                ) as server,
            ):
                mapping = mapping_tpl.override_endpoint_hosts("127.0.0.1", emu.port)

                # 1. Wrong API key -> 401 auth_error, rows preserved in SQLite, health == error (503).
                with DurableBuffer(db_path, retry_backoff=fast) as buf:
                    bad_ingest = IngestClient(server.base_url, api_key="wrong-key")
                    with EdgeGateway(
                        mapping, buf, bad_ingest, modbus_backoff=fast, health_port=0
                    ) as gw:
                        emu.update_channels(profile.sample(0, t0))
                        gw.poll_once(now=t0 + timedelta(seconds=10))
                        gw.flush_and_enqueue(now=t0 + timedelta(minutes=1))
                        out = gw.drain_once(now_epoch=100.0)
                        self.assertEqual(out.kind, "auth_error")
                        self.assertEqual(out.status_code, 401)
                        self.assertEqual(buf.stats()["pending"], 1)
                        self.assertEqual(buf.stats()["dead_letter"], 0)

                        # Check local HTTP /health returns 503 on error and rejects POST with 405.
                        hp = gw.health_server.port  # type: ignore[union-attr]
                        with self.assertRaises(urllib.error.HTTPError) as err_ctx:
                            urllib.request.urlopen(f"http://127.0.0.1:{hp}/health", timeout=2.0)
                        self.assertEqual(err_ctx.exception.code, 503)
                        snap = json.loads(err_ctx.exception.read().decode("utf-8"))
                        self.assertEqual(snap["status"], "error")
                        self.assertTrue(snap["ingest"]["auth_error"])
                        self.assertNotIn("wrong-key", json.dumps(snap))

                        post_req = urllib.request.Request(
                            f"http://127.0.0.1:{hp}/health", data=b"{}", method="POST"
                        )
                        with self.assertRaises(urllib.error.HTTPError) as post_err:
                            urllib.request.urlopen(post_req, timeout=2.0)
                        self.assertEqual(post_err.exception.code, 405)

                # 2. Restart with valid key + inject one out-of-window row -> 422 row isolation!
                with DurableBuffer(db_path, retry_backoff=fast) as buf2:
                    # Add a row before server.min_ts so batch triggers 422.
                    buf2.enqueue(
                        mapping.gateway_id,
                        {"ts": (t0 - timedelta(minutes=5)).isoformat(), "office": 5.0},
                    )
                    good_ingest = IngestClient(server.base_url, api_key=secret)
                    with EdgeGateway(mapping, buf2, good_ingest, modbus_backoff=fast) as gw2:
                        outcome = gw2.drain_once(now_epoch=200.0)
                        self.assertEqual(outcome.accepted, 1)
                        self.assertEqual(outcome.rejected, 1)
                        self.assertEqual(buf2.stats()["acked"], 1)
                        self.assertEqual(buf2.stats()["dead_letter"], 1)
                        self.assertEqual(buf2.stats()["pending"], 0)
                        self.assertEqual(len(server.stored_readings_sorted()), 1)

    def test_health_server_refuses_non_loopback_bind(self) -> None:
        from gateway.edge.health import GatewayHealth

        h = GatewayHealth(gateway_id="gw", ingest_endpoint="http://127.0.0.1:7860/api/ingest")
        with self.assertRaises(ValueError):
            LocalHealthServer(h, host="0.0.0.0", port=0)

    def test_reproducible_demo_passes_all_checks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "demo_report.json"
            report = run_demo(work_dir=tmp, json_out=str(out_json))
            self.assertTrue(report["all_checks_passed"], msg=json.dumps(report, indent=2))
            self.assertTrue(out_json.exists())


if __name__ == "__main__":
    unittest.main()
