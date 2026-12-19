"""Unit and loopback tests for Modbus TCP protocol, read-only guards, emulator, and client."""

from __future__ import annotations

from pathlib import Path
import socket
import struct
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.constants import (
    EX_GATEWAY_TARGET_FAILED,
    EX_ILLEGAL_DATA_ADDRESS,
    EX_ILLEGAL_DATA_VALUE,
    EX_ILLEGAL_FUNCTION,
    FC_READ_HOLDING_REGISTERS,
    FC_READ_INPUT_REGISTERS,
    KNOWN_WRITE_FUNCTION_CODES,
)
from gateway.edge.mapping import EndpointConfig
from gateway.edge.modbus_client import BackoffPolicy, ModbusConnectionError, ReadOnlyModbusClient
from gateway.edge.modbus_emulator import LocalModbusEmulator
from gateway.edge.modbus_protocol import (
    MBAP_HEADER_LEN,
    MODBUS_PROTOCOL_ID,
    ModbusExceptionError,
    ReadOnlyViolationError,
    decode_mbap_header,
    decode_read_response,
    decode_registers_to_value,
    encode_read_request,
    encode_read_response,
    encode_value_to_registers,
)


def _raw_modbus_exchange(host: str, port: int, unit_id: int, pdu: bytes) -> bytes:
    frame = struct.pack(">HHHB", 7, MODBUS_PROTOCOL_ID, 1 + len(pdu), unit_id) + pdu
    with socket.create_connection((host, port), timeout=2.0) as sock:
        sock.sendall(frame)
        header = sock.recv(MBAP_HEADER_LEN)
        _, _, length, _ = decode_mbap_header(header)
        return sock.recv(length - 1)


class TestModbusProtocolAndEmulator(unittest.TestCase):
    def test_register_codecs_round_trip(self) -> None:
        cases = [
            ("uint16", 42000.0, 1.0, 0.0, 1e-6),
            ("int16", -1234.0, 1.0, 0.0, 1e-6),
            ("uint32_be", 1_450_000.0, 0.001, 0.0, 1e-3),
            ("int32_be", -987_654.0, 0.01, 5.0, 1e-3),
            ("uint32_word_swap", 2_500_000.0, 0.001, 0.0, 1e-3),
            ("int32_word_swap", -123_456.0, 0.1, 0.0, 1e-3),
            ("float32_be", 1147.25, 0.001, 0.0, 1e-2),
            ("float32_word_swap", 291.625, 1.0, 0.0, 1e-3),
            ("float32_le", 59.875, 1.0, 0.0, 1e-3),
        ]
        for dtype, raw_val, scale, offset, tol in cases:
            words = encode_value_to_registers(raw_val, dtype)
            decoded = decode_registers_to_value(words, dtype, scale=scale, offset=offset)
            self.assertAlmostEqual(decoded, raw_val * scale + offset, delta=tol, msg=dtype)

    def test_encode_read_request_rejects_all_write_function_codes(self) -> None:
        for fc in (*KNOWN_WRITE_FUNCTION_CODES, 0x01, 0x02, 0x08):
            with self.assertRaises(ReadOnlyViolationError):
                encode_read_request(1, 1, fc, 0, 2)

    def test_encode_decode_read_round_trip(self) -> None:
        req = encode_read_request(42, 3, FC_READ_HOLDING_REGISTERS, 100, 2)
        tx, proto, length, unit = decode_mbap_header(req[:MBAP_HEADER_LEN])
        self.assertEqual((tx, proto, length, unit), (42, 0, 6, 3))
        resp = encode_read_response(42, 3, FC_READ_HOLDING_REGISTERS, [0x448F, 0x6000])
        words = decode_read_response(
            42, 3, FC_READ_HOLDING_REGISTERS, 2, resp[:MBAP_HEADER_LEN], resp[MBAP_HEADER_LEN:]
        )
        self.assertEqual(words, [0x448F, 0x6000])

    def test_emulator_refuses_non_loopback_host(self) -> None:
        for host in ("0.0.0.0", "192.168.1.50", "10.0.0.1"):
            with self.assertRaises(ValueError):
                LocalModbusEmulator(host=host, port=0)

    def test_emulator_serves_fc03_fc04_and_rejects_writes_and_bad_requests(self) -> None:
        with LocalModbusEmulator(host="127.0.0.1", port=0) as emu:
            emu.set_value(1, FC_READ_HOLDING_REGISTERS, 100, 1436.5, data_type="float32_be", scale=0.001)
            emu.set_value(1, FC_READ_INPUT_REGISTERS, 200, 40.25, data_type="float32_word_swap", scale=1.0)

            ep = EndpointConfig(id="emu", host="127.0.0.1", port=emu.port, timeout_s=2.0)
            with ReadOnlyModbusClient(ep, backoff=BackoffPolicy(base_s=0.01, max_s=0.05, jitter_ratio=0.0)) as client:
                w3 = client.read_registers(1, FC_READ_HOLDING_REGISTERS, 100, 2)
                self.assertAlmostEqual(
                    decode_registers_to_value(w3, "float32_be", scale=0.001), 1436.5, delta=0.05
                )
                w4 = client.read_registers(1, FC_READ_INPUT_REGISTERS, 200, 2)
                self.assertAlmostEqual(
                    decode_registers_to_value(w4, "float32_word_swap", scale=1.0), 40.25, delta=0.01
                )

                # Client refuses write FCs before touching the socket.
                for fc in KNOWN_WRITE_FUNCTION_CODES:
                    with self.assertRaises(ReadOnlyViolationError):
                        client.read_registers(1, fc, 100, 1)

                # Unknown address -> Modbus exception 0x02 (socket remains usable).
                with self.assertRaises(ModbusExceptionError) as ctx_addr:
                    client.read_registers(1, FC_READ_HOLDING_REGISTERS, 999, 2)
                self.assertEqual(ctx_addr.exception.exception_code, EX_ILLEGAL_DATA_ADDRESS)

                # Unknown unit ID -> Modbus exception 0x0B.
                with self.assertRaises(ModbusExceptionError) as ctx_unit:
                    client.read_registers(99, FC_READ_HOLDING_REGISTERS, 100, 2)
                self.assertEqual(ctx_unit.exception.exception_code, EX_GATEWAY_TARGET_FAILED)

            # Raw write attempts against emulator -> Exception 0x01 + audit counter.
            for fc in (0x05, 0x06, 0x0F, 0x10):
                resp_pdu = _raw_modbus_exchange("127.0.0.1", emu.port, 1, struct.pack(">BHH", fc, 100, 1))
                self.assertEqual(resp_pdu[0], fc | 0x80)
                self.assertEqual(resp_pdu[1], EX_ILLEGAL_FUNCTION)
            self.assertEqual(emu.rejected_write_attempts, 4)

            # Invalid quantity 0 -> Exception 0x03.
            bad_qty = _raw_modbus_exchange(
                "127.0.0.1", emu.port, 1, struct.pack(">BHH", FC_READ_HOLDING_REGISTERS, 100, 0)
            )
            self.assertEqual(bad_qty[1], EX_ILLEGAL_DATA_VALUE)

    def test_client_auto_reconnects_after_drop_and_backs_off_when_down(self) -> None:
        with LocalModbusEmulator(host="127.0.0.1", port=0) as emu:
            emu.set_value(1, FC_READ_HOLDING_REGISTERS, 100, 500.0, data_type="float32_be")
            ep = EndpointConfig(id="emu", host="127.0.0.1", port=emu.port, timeout_s=1.0)
            backoff = BackoffPolicy(base_s=0.05, max_s=0.2, factor=2.0, jitter_ratio=0.0)
            with ReadOnlyModbusClient(ep, backoff=backoff) as client:
                words1 = client.read_registers(1, FC_READ_HOLDING_REGISTERS, 100, 2)
                self.assertAlmostEqual(decode_registers_to_value(words1, "float32_be"), 500.0, delta=0.01)
                self.assertEqual(client.reconnects, 0)

                # Simulate link drop; client transparently reconnects on next read.
                emu.drop_active_connections()
                words2 = client.read_registers(1, FC_READ_HOLDING_REGISTERS, 100, 2)
                self.assertAlmostEqual(decode_registers_to_value(words2, "float32_be"), 500.0, delta=0.01)
                self.assertEqual(client.reconnects, 1)

        # Now emulator is stopped -> connection fails and enters backoff.
        with ReadOnlyModbusClient(ep, backoff=BackoffPolicy(base_s=5.0, max_s=10.0, jitter_ratio=0.0)) as client:
            with self.assertRaises(ModbusConnectionError):
                client.read_registers(1, FC_READ_HOLDING_REGISTERS, 100, 2)
            self.assertEqual(client.consecutive_failures, 1)
            with self.assertRaises(ModbusConnectionError) as ctx_backoff:
                client.read_registers(1, FC_READ_HOLDING_REGISTERS, 100, 2)
            self.assertIn("backoff", str(ctx_backoff.exception).lower())


if __name__ == "__main__":
    unittest.main()
