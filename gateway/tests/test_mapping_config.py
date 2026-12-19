"""Tests for configurable read-only Modbus register mappings and multi-source summation."""

from __future__ import annotations

import copy
import json
from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.buffer import DurableBuffer
from gateway.edge.constants import ALL_CHANNELS, FC_READ_HOLDING_REGISTERS, IST
from gateway.edge.ingest_client import IngestClient
from gateway.edge.mapping import MappingConfigError, load_mapping, parse_mapping
from gateway.edge.modbus_emulator import LocalModbusEmulator
from gateway.edge.runner import EdgeGateway

CONFIG_DIR = REPO_ROOT / "gateway" / "configs"


class TestMappingConfig(unittest.TestCase):
    def test_pm2230_published_registers_in_local_emulation(self):
        template = json.loads((CONFIG_DIR / "schneider_pilot_template.json").read_text(encoding="utf8"))
        local = json.loads((CONFIG_DIR / "generic_emulator_map.json").read_text(encoding="utf8"))
        local["channels"] = template["channels"][:2]
        for channel in local["channels"]:
            channel["sources"][0]["endpoint_id"] = local["endpoints"][0]["id"]
        mapping = parse_mapping(local)
        self.assertEqual([(c.channel, c.sources[0].pdu_address) for c in mapping.channels],
                         [("incomer_kw", 3059), ("incomer_kvar", 3067)])
        self.assertFalse(mapping.verified_against_datasheet)

    def test_generic_emulator_map_loads_and_declares_unverified_status(self) -> None:
        mapping = load_mapping(CONFIG_DIR / "generic_emulator_map.json")
        self.assertEqual(mapping.mapping_status, "generic_emulator_unverified")
        self.assertFalse(mapping.verified_against_datasheet)
        mapped_channels = {c.channel for c in mapping.channels}
        self.assertEqual(mapped_channels, set(ALL_CHANNELS))

    def test_schneider_template_rejected_until_populated(self) -> None:
        with self.assertRaises(MappingConfigError) as ctx:
            load_mapping(CONFIG_DIR / "schneider_pilot_template.json")
        self.assertIn("template", str(ctx.exception).lower())

    def test_rejects_write_function_code_unknown_channel_and_cidr_host(self) -> None:
        base = json.loads((CONFIG_DIR / "generic_emulator_map.json").read_text(encoding="utf-8"))

        bad_fc = copy.deepcopy(base)
        bad_fc["channels"][0]["sources"][0]["function_code"] = 6
        with self.assertRaises(MappingConfigError):
            parse_mapping(bad_fc)

        bad_ch = copy.deepcopy(base)
        bad_ch["channels"][0]["channel"] = "nonexistent_feeder"
        with self.assertRaises(MappingConfigError):
            parse_mapping(bad_ch)

        bad_host = copy.deepcopy(base)
        bad_host["endpoints"][0]["host"] = "192.168.1.0/24"
        with self.assertRaises(MappingConfigError):
            parse_mapping(bad_host)

        bad_verified = copy.deepcopy(base)
        bad_verified["verified_against_datasheet"] = True
        with self.assertRaises(MappingConfigError):
            parse_mapping(bad_verified)

    def test_one_based_address_and_12_pulse_furnace_sum(self) -> None:
        raw = {
            "name": "12-pulse test map",
            "gateway_id": "test-12pulse",
            "timezone": "Asia/Kolkata",
            "mapping_status": "generic_emulator_unverified",
            "verified_against_datasheet": False,
            "source_reference": "Unit test generic layout",
            "endpoints": [{"id": "emu", "host": "127.0.0.1", "port": 15020}],
            "channels": [
                {
                    "channel": "furnace",
                    "combine": "sum",
                    "on_negative": "reject",
                    "sources": [
                        {
                            "endpoint_id": "emu",
                            "unit_id": 9,
                            "function_code": 3,
                            "address_base": 1,
                            "address": 201,
                            "data_type": "float32_be",
                            "scale": 0.001,
                        },
                        {
                            "endpoint_id": "emu",
                            "unit_id": 10,
                            "function_code": 3,
                            "address_base": 1,
                            "address": 201,
                            "data_type": "float32_be",
                            "scale": 0.001,
                        },
                    ],
                }
            ],
        }
        mapping = parse_mapping(raw)
        self.assertEqual(mapping.channels[0].sources[0].pdu_address, 200)

        with LocalModbusEmulator(host="127.0.0.1", port=0) as emu:
            emu.set_value(9, FC_READ_HOLDING_REGISTERS, 200, 560.0, data_type="float32_be", scale=0.001)
            emu.set_value(10, FC_READ_HOLDING_REGISTERS, 200, 580.0, data_type="float32_be", scale=0.001)
            live_map = mapping.override_endpoint_hosts("127.0.0.1", emu.port)
            with DurableBuffer(":memory:") as buf:
                client = IngestClient("http://127.0.0.1:9", api_key="unused")
                with EdgeGateway(live_map, buf, client) as gw:
                    sample = gw.poll_once()
                    self.assertAlmostEqual(sample["furnace"], 1140.0, delta=0.1)


if __name__ == "__main__":
    unittest.main()
