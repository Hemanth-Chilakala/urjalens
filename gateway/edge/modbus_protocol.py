"""Pure-stdlib Modbus TCP MBAP framing, read-only guards, and register codecs.

Implements only the read-only Modbus TCP subset needed for energy metering:
- FC03 (0x03): Read Holding Registers
- FC04 (0x04): Read Input Registers

Any attempt to build a non-read-only request raises ``ReadOnlyViolationError``
before bytes are serialized or placed on a socket.
"""

from __future__ import annotations

import math
import struct
from typing import Iterable, Sequence

from .constants import (
    ALLOWED_READ_FUNCTION_CODES,
    EX_ILLEGAL_DATA_ADDRESS,
    EX_ILLEGAL_DATA_VALUE,
    EX_ILLEGAL_FUNCTION,
    MAX_MODBUS_REGISTER_COUNT,
)

MBAP_HEADER_LEN = 7
MODBUS_PROTOCOL_ID = 0x0000

SUPPORTED_DATA_TYPES: dict[str, int] = {
    "uint16": 1,
    "int16": 1,
    "uint32_be": 2,
    "int32_be": 2,
    "uint32_word_swap": 2,
    "int32_word_swap": 2,
    "float32_be": 2,
    "float32_word_swap": 2,
    "float32_le": 2,
}


class ModbusProtocolError(Exception):
    """Raised on malformed Modbus TCP MBAP or PDU frames."""


class ReadOnlyViolationError(ModbusProtocolError):
    """Raised whenever a non-read-only Modbus function code is requested."""


class ModbusExceptionError(ModbusProtocolError):
    """Raised when a Modbus server returns an exception PDU."""

    def __init__(self, function_code: int, exception_code: int) -> None:
        self.function_code = function_code
        self.exception_code = exception_code
        names = {
            EX_ILLEGAL_FUNCTION: "Illegal Function",
            EX_ILLEGAL_DATA_ADDRESS: "Illegal Data Address",
            EX_ILLEGAL_DATA_VALUE: "Illegal Data Value",
            0x04: "Server Device Failure",
            0x0A: "Gateway Path Unavailable",
            0x0B: "Gateway Target Device Failed to Respond",
        }
        label = names.get(exception_code, f"Code 0x{exception_code:02X}")
        super().__init__(
            f"Modbus exception on FC 0x{function_code:02X}: 0x{exception_code:02X} ({label})"
        )


def assert_read_only_fc(function_code: int) -> int:
    """Enforce the strict read-only function code whitelist."""
    if not isinstance(function_code, int) or isinstance(function_code, bool):
        raise ReadOnlyViolationError(f"Invalid Modbus function code type: {function_code!r}")
    if function_code not in ALLOWED_READ_FUNCTION_CODES:
        raise ReadOnlyViolationError(
            f"Refused non-read-only Modbus function code 0x{function_code:02X}; "
            f"only FC03 (0x03) and FC04 (0x04) are permitted."
        )
    return function_code


def encode_read_request(
    transaction_id: int,
    unit_id: int,
    function_code: int,
    start_address: int,
    quantity: int,
) -> bytes:
    """Build a Modbus TCP MBAP + read-register request frame (FC03 or FC04 only)."""
    fc = assert_read_only_fc(function_code)
    if not (0 <= transaction_id <= 0xFFFF):
        raise ModbusProtocolError(f"transaction_id out of range: {transaction_id}")
    if not (0 <= unit_id <= 0xFF):
        raise ModbusProtocolError(f"unit_id out of range: {unit_id}")
    if not (0 <= start_address <= 0xFFFF):
        raise ModbusProtocolError(f"start_address out of range: {start_address}")
    if not (1 <= quantity <= MAX_MODBUS_REGISTER_COUNT):
        raise ModbusProtocolError(
            f"register quantity must be 1..{MAX_MODBUS_REGISTER_COUNT}, got {quantity}"
        )
    pdu = struct.pack(">BHH", fc, start_address, quantity)
    length = 1 + len(pdu)  # unit_id + PDU
    mbap = struct.pack(">HHHB", transaction_id, MODBUS_PROTOCOL_ID, length, unit_id)
    return mbap + pdu


def decode_mbap_header(header: bytes) -> tuple[int, int, int, int]:
    """Decode a 7-byte Modbus TCP MBAP header -> (tx_id, protocol_id, length, unit_id)."""
    if len(header) != MBAP_HEADER_LEN:
        raise ModbusProtocolError(f"Expected {MBAP_HEADER_LEN}-byte MBAP header, got {len(header)}")
    tx_id, proto_id, length, unit_id = struct.unpack(">HHHB", header)
    if proto_id != MODBUS_PROTOCOL_ID:
        raise ModbusProtocolError(f"Unsupported Modbus protocol id: 0x{proto_id:04X}")
    if length < 2 or length > 256:
        raise ModbusProtocolError(f"Invalid MBAP length field: {length}")
    return tx_id, proto_id, length, unit_id


def encode_read_response(
    transaction_id: int,
    unit_id: int,
    function_code: int,
    registers: Sequence[int],
) -> bytes:
    """Build a Modbus TCP FC03/FC04 response frame from 16-bit register words."""
    fc = assert_read_only_fc(function_code)
    if not (1 <= len(registers) <= MAX_MODBUS_REGISTER_COUNT):
        raise ModbusProtocolError(f"Invalid register count in response: {len(registers)}")
    byte_count = len(registers) * 2
    payload = struct.pack(f">BB{len(registers)}H", fc, byte_count, *(r & 0xFFFF for r in registers))
    length = 1 + len(payload)
    mbap = struct.pack(">HHHB", transaction_id & 0xFFFF, MODBUS_PROTOCOL_ID, length, unit_id & 0xFF)
    return mbap + payload


def encode_exception_response(
    transaction_id: int,
    unit_id: int,
    function_code: int,
    exception_code: int,
) -> bytes:
    """Build a standard Modbus TCP exception frame (fc | 0x80, exception_code)."""
    pdu = struct.pack(">BB", (function_code & 0x7F) | 0x80, exception_code & 0xFF)
    length = 1 + len(pdu)
    mbap = struct.pack(">HHHB", transaction_id & 0xFFFF, MODBUS_PROTOCOL_ID, length, unit_id & 0xFF)
    return mbap + pdu


def decode_read_response(
    expected_tx_id: int,
    expected_unit_id: int,
    expected_fc: int,
    expected_quantity: int,
    header: bytes,
    pdu: bytes,
) -> list[int]:
    """Validate and decode a Modbus TCP FC03/FC04 response into 16-bit unsigned words."""
    assert_read_only_fc(expected_fc)
    tx_id, _, length, unit_id = decode_mbap_header(header)
    if tx_id != expected_tx_id:
        raise ModbusProtocolError(
            f"Transaction ID mismatch: expected {expected_tx_id}, got {tx_id}"
        )
    if unit_id != expected_unit_id:
        raise ModbusProtocolError(
            f"Unit ID mismatch: expected {expected_unit_id}, got {unit_id}"
        )
    if len(pdu) != length - 1 or len(pdu) < 2:
        raise ModbusProtocolError(f"Truncated or invalid PDU length: {len(pdu)}")

    resp_fc = pdu[0]
    if resp_fc == (expected_fc | 0x80):
        raise ModbusExceptionError(expected_fc, pdu[1])
    if resp_fc != expected_fc:
        raise ModbusProtocolError(
            f"Unexpected function code in response: expected 0x{expected_fc:02X}, got 0x{resp_fc:02X}"
        )

    byte_count = pdu[1]
    expected_bytes = expected_quantity * 2
    if byte_count != expected_bytes or len(pdu) != 2 + byte_count:
        raise ModbusProtocolError(
            f"Byte count mismatch: expected {expected_bytes}, got {byte_count} (pdu len {len(pdu)})"
        )
    return list(struct.unpack(f">{expected_quantity}H", pdu[2:]))


def register_word_count(data_type: str) -> int:
    """Return the number of 16-bit registers required for a data type."""
    if data_type not in SUPPORTED_DATA_TYPES:
        raise ValueError(
            f"Unsupported data_type {data_type!r}; supported: {sorted(SUPPORTED_DATA_TYPES)}"
        )
    return SUPPORTED_DATA_TYPES[data_type]


def encode_value_to_registers(value: float, data_type: str) -> list[int]:
    """Encode a numeric value into 1 or 2 16-bit Modbus register words."""
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise ValueError(f"Cannot encode non-finite value: {value!r}")
    if data_type == "uint16":
        iv = int(round(value))
        if not (0 <= iv <= 0xFFFF):
            raise ValueError(f"uint16 out of range: {iv}")
        return [iv]
    if data_type == "int16":
        iv = int(round(value))
        if not (-0x8000 <= iv <= 0x7FFF):
            raise ValueError(f"int16 out of range: {iv}")
        return [struct.unpack(">H", struct.pack(">h", iv))[0]]
    if data_type == "uint32_be":
        iv = int(round(value))
        if not (0 <= iv <= 0xFFFFFFFF):
            raise ValueError(f"uint32 out of range: {iv}")
        return list(struct.unpack(">2H", struct.pack(">I", iv)))
    if data_type == "int32_be":
        iv = int(round(value))
        if not (-0x80000000 <= iv <= 0x7FFFFFFF):
            raise ValueError(f"int32 out of range: {iv}")
        return list(struct.unpack(">2H", struct.pack(">i", iv)))
    if data_type == "uint32_word_swap":
        hi, lo = encode_value_to_registers(value, "uint32_be")
        return [lo, hi]
    if data_type == "int32_word_swap":
        hi, lo = encode_value_to_registers(value, "int32_be")
        return [lo, hi]
    if data_type == "float32_be":
        return list(struct.unpack(">2H", struct.pack(">f", float(value))))
    if data_type == "float32_word_swap":
        hi, lo = struct.unpack(">2H", struct.pack(">f", float(value)))
        return [lo, hi]
    if data_type == "float32_le":
        raw = struct.pack("<f", float(value))
        return list(struct.unpack(">2H", raw))
    raise ValueError(f"Unsupported data_type: {data_type!r}")


def decode_registers_to_value(
    registers: Iterable[int],
    data_type: str,
    scale: float = 1.0,
    offset: float = 0.0,
) -> float:
    """Decode 1 or 2 16-bit Modbus register words into a scaled engineering float."""
    words = [int(w) & 0xFFFF for w in registers]
    expected = register_word_count(data_type)
    if len(words) != expected:
        raise ValueError(f"data_type {data_type!r} needs {expected} registers, got {len(words)}")

    if data_type == "uint16":
        raw_val = float(words[0])
    elif data_type == "int16":
        raw_val = float(struct.unpack(">h", struct.pack(">H", words[0]))[0])
    elif data_type == "uint32_be":
        raw_val = float(struct.unpack(">I", struct.pack(">2H", words[0], words[1]))[0])
    elif data_type == "int32_be":
        raw_val = float(struct.unpack(">i", struct.pack(">2H", words[0], words[1]))[0])
    elif data_type == "uint32_word_swap":
        raw_val = float(struct.unpack(">I", struct.pack(">2H", words[1], words[0]))[0])
    elif data_type == "int32_word_swap":
        raw_val = float(struct.unpack(">i", struct.pack(">2H", words[1], words[0]))[0])
    elif data_type == "float32_be":
        raw_val = float(struct.unpack(">f", struct.pack(">2H", words[0], words[1]))[0])
    elif data_type == "float32_word_swap":
        raw_val = float(struct.unpack(">f", struct.pack(">2H", words[1], words[0]))[0])
    elif data_type == "float32_le":
        raw_val = float(struct.unpack("<f", struct.pack(">2H", words[0], words[1]))[0])
    else:  # pragma: no cover
        raise ValueError(f"Unsupported data_type: {data_type!r}")

    if not math.isfinite(raw_val):
        raise ValueError(f"Decoded non-finite Modbus value for {data_type!r}: {raw_val!r}")
    return raw_val * float(scale) + float(offset)
