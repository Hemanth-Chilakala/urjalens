"""Integration test verifying EdgeGateway directly against the real UrjaLens FastAPI /api/ingest.

Runs automatically when ``fastapi`` and ``urjalens_api`` are available in the
environment (such as the repo's VM virtualenv) and skips cleanly when run under
a bare stdlib-only Python interpreter.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path
import sys
import tempfile
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
for extra in (REPO_ROOT, REPO_ROOT / "api", REPO_ROOT / "engine"):
    if str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

try:
    from fastapi.testclient import TestClient
    import pandas as pd
    from urjalens_api.main import create_app
    from urjalens_api.settings import Settings

    HAS_REAL_API = True
except ImportError:
    HAS_REAL_API = False

from gateway.edge.aggregator import MinuteAggregator
from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import IST
from gateway.edge.esp32_ina219 import INA219Adapter
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mapping import load_mapping
from gateway.edge.modbus_client import BackoffPolicy
from gateway.edge.modbus_emulator import FoundryLoadProfile, LocalModbusEmulator
from gateway.edge.runner import EdgeGateway

GENERIC_MAP = REPO_ROOT / "gateway" / "configs" / "generic_emulator_map.json"
INA219_FIXTURE = REPO_ROOT / "gateway" / "lab_esp32_ina219" / "sample_frames.ndjson"


@unittest.skipUnless(HAS_REAL_API, "fastapi / urjalens_api not installed in this interpreter")
class TestRealUrjaLensApiCompatibility(unittest.TestCase):
    def test_edge_gateway_and_ina219_deliver_to_real_fastapi_ingest(self) -> None:
        api_key = "vm-integration-ingest-key"
        demo_at = "2026-11-28T20:05:00+05:30"
        t0 = datetime(2026, 11, 28, 19, 58, 0, tzinfo=IST)
        fast = BackoffPolicy(base_s=0.01, max_s=0.05, factor=2.0, jitter_ratio=0.0)
        mapping_tpl = load_mapping(GENERIC_MAP)
        profile = FoundryLoadProfile()

        with tempfile.TemporaryDirectory() as tmp:
            api_db = Path(tmp) / "urjalens_api.db"
            gw_db = Path(tmp) / "gateway_buf.sqlite"
            settings = Settings(
                db_path=str(api_db),
                demo_at=demo_at,
                ingest_api_key=api_key,
                ingest_provenance="measured",
                public_demo=False,
                log_level="WARNING",
            )

            with TestClient(create_app(settings)) as test_client:
                def _testclient_transport(url, headers, body, timeout_s):
                    path = "/" + url.split("://", 1)[1].split("/", 1)[1]
                    resp = test_client.post(path, headers=headers, content=body)
                    return int(resp.status_code), bytes(resp.content)

                with (
                    LocalModbusEmulator(host="127.0.0.1", port=0, mapping=mapping_tpl) as emu,
                    DurableBuffer(gw_db, retry_backoff=fast) as buf,
                ):
                    live_map = mapping_tpl.override_endpoint_hosts("127.0.0.1", emu.port)
                    ingest = IngestClient(
                        "http://127.0.0.1:7860",
                        api_key=api_key,
                        transport=_testclient_transport,
                    )
                    with EdgeGateway(live_map, buf, ingest, modbus_backoff=fast) as gw:
                        emu.update_channels(profile.sample(0, t0))
                        gw.poll_once(now=t0 + timedelta(seconds=15))
                        emu.update_channels(profile.sample(1, t0 + timedelta(minutes=1)))
                        gw.poll_once(now=t0 + timedelta(minutes=1, seconds=15))
                        gw.flush_and_enqueue(now=t0 + timedelta(minutes=2))
                        outcome = gw.drain_once()

                        self.assertTrue(outcome.ok, msg=str(outcome))
                        self.assertEqual(outcome.status_code, 200)
                        self.assertEqual(outcome.accepted, 2)
                        self.assertEqual(outcome.provenance, "measured")

                        # Verify persisted values in the real UrjaLens Store.
                        stamp = pd.Timestamp(t0.isoformat())
                        stored = test_client.app.state.demo.store.read_readings(
                            stamp, stamp + pd.Timedelta(minutes=1)
                        )
                        expected_furnace = profile.sample(0, t0)["furnace"]
                        self.assertAlmostEqual(float(stored["furnace"].iloc[0]), expected_furnace, delta=0.1)

                        # Partial-channel INA219 replay updates office while preserving furnace.
                        ina_stamp = pd.Timestamp("2026-11-28T19:50:00+05:30")
                        prev_furnace = float(
                            test_client.app.state.demo.dataset.readings.loc[ina_stamp, "furnace"]
                        )
                        ina_agg = MinuteAggregator(tz=IST)
                        INA219Adapter(target_channel="office", bench_scale_factor=1.0).ingest_file(
                            INA219_FIXTURE, ina_agg
                        )
                        for row in ina_agg.flush_up_to(
                            datetime(2026, 11, 28, 19, 52, 0, tzinfo=IST), include_current=True
                        ):
                            buf.enqueue("urjalens-lab-ina219-01", row)
                        ina_out = ingest.drain_buffer(buf, gateway_id="urjalens-lab-ina219-01")
                        self.assertTrue(ina_out.ok, msg=str(ina_out))
                        self.assertEqual(ina_out.accepted, 2)
                        ina_stored = test_client.app.state.demo.store.read_readings(
                            ina_stamp, ina_stamp + pd.Timedelta(minutes=1)
                        )
                        self.assertAlmostEqual(float(ina_stored["furnace"].iloc[0]), prev_furnace, delta=0.01)
                        self.assertAlmostEqual(float(ina_stored["office"].iloc[0]), 0.000613, delta=0.0001)

                        # Verify public_demo=True returns 403 and preserves rows in buffer.
                        settings.public_demo = True
                        buf.enqueue(
                            live_map.gateway_id,
                            {"ts": (t0 + timedelta(minutes=2)).isoformat(), "office": 11.0},
                        )
                        blocked = gw.drain_once()
                        self.assertEqual(blocked.kind, "auth_error")
                        self.assertEqual(blocked.status_code, 403)
                        self.assertEqual(buf.stats()["pending"], 1)


if __name__ == "__main__":
    unittest.main()
