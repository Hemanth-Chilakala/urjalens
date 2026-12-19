"""Isolated loopback-only local Modbus TCP meter emulator for UrjaLens 2.0.

Safety guarantees:
- Binds strictly to loopback (127.0.0.1 / ::1). Non-loopback bind attempts fail.
- Serves only read-only function codes FC03 (Holding Registers) and FC04 (Input Registers).
- Rejects all write/control function codes (FC05/06/0F/10/16/17, etc.) with standard
  Modbus Exception 0x01 (Illegal Function) and logs an audit counter.
"""

from __future__ import annotations

from datetime import datetime
import math
import socket
import socketserver
import struct
import threading
import time
from typing import Mapping

from .constants import (
    ALLOWED_READ_FUNCTION_CODES,
    EX_GATEWAY_TARGET_FAILED,
    EX_ILLEGAL_DATA_ADDRESS,
    EX_ILLEGAL_DATA_VALUE,
    EX_ILLEGAL_FUNCTION,
    FC_READ_HOLDING_REGISTERS,
    FC_READ_INPUT_REGISTERS,
    KNOWN_WRITE_FUNCTION_CODES,
    MAX_MODBUS_REGISTER_COUNT,
    ensure_loopback_host,
)
from .mapping import GatewayMapping
from .modbus_protocol import (
    MBAP_HEADER_LEN,
    ModbusProtocolError,
    decode_mbap_header,
    encode_exception_response,
    encode_read_response,
    encode_value_to_registers,
)


def _recv_exact(sock: socket.socket, count: int) -> bytes | None:
    chunks: list[bytes] = []
    remaining = count
    while remaining > 0:
        try:
            chunk = sock.recv(remaining)
        except TimeoutError:
            if remaining == count:
                raise
            return None
        except OSError:
            return None
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


class FoundryLoadProfile:
    """Deterministic foundry channel generator aligned with Sri Murugan Castings loads."""

    def __init__(self, unmetered_share: float = 0.02, power_factor: float = 0.96) -> None:
        self.unmetered_share = unmetered_share
        self.power_factor = power_factor

    def sample(self, step: int = 0, ts: datetime | None = None) -> dict[str, float]:
        """Return deterministic kW/kvar values for all 10 UrjaLens channels."""
        # Cycle through melt (0..3), hold (4), tap-off (5) phases for realistic shapes.
        phase = step % 6
        ripple = math.sin(step * 0.7) * 0.015
        if phase in (0, 1, 2, 3):
            furnace = 1140.0 * (1.0 + ripple)
        elif phase == 4:
            furnace = 175.0 * (1.0 + ripple)
        else:
            furnace = 18.0

        hour = ts.hour if ts is not None else 14
        in_shift = 6 <= hour < 22
        sand_plant = (108.0 * (1.0 + ripple)) if in_shift else 4.0
        fettling = (58.0 * (1.0 - ripple)) if (8 <= hour < 20) else 2.0
        dust_collector = 44.5 if in_shift else 1.5
        compressor = 39.0 if in_shift else 8.5
        cooling = 24.0 if (in_shift or furnace > 50.0) else 6.0
        lighting = 24.0 if in_shift else 7.5
        office = 10.2 if (9 <= hour < 18) else 2.5

        sub_total = (
            furnace
            + sand_plant
            + fettling
            + dust_collector
            + compressor
            + cooling
            + lighting
            + office
        )
        incomer_kw = sub_total / max(0.5, 1.0 - self.unmetered_share)
        pf = min(0.995, max(0.80, self.power_factor))
        incomer_kvar = incomer_kw * math.tan(math.acos(pf))

        return {
            "furnace": round(furnace, 3),
            "sand_plant": round(sand_plant, 3),
            "fettling": round(fettling, 3),
            "dust_collector": round(dust_collector, 3),
            "compressor": round(compressor, 3),
            "cooling": round(cooling, 3),
            "lighting": round(lighting, 3),
            "office": round(office, 3),
            "incomer_kw": round(incomer_kw, 3),
            "incomer_kvar": round(incomer_kvar, 3),
        }


class _ModbusTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address: tuple[str, int], emulator: LocalModbusEmulator) -> None:
        self.emulator = emulator
        super().__init__(server_address, _ModbusTCPHandler)


class _ModbusTCPHandler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        emulator: LocalModbusEmulator = self.server.emulator  # type: ignore[attr-defined]
        sock: socket.socket = self.request
        sock.settimeout(1.0)
        emulator._register_client_socket(sock)
        try:
            while not emulator._stop_event.is_set():
                try:
                    header = _recv_exact(sock, MBAP_HEADER_LEN)
                except socket.timeout:
                    continue
                if header is None:
                    break
                try:
                    tx_id, _, length, unit_id = decode_mbap_header(header)
                except ModbusProtocolError:
                    break
                try:
                    pdu = _recv_exact(sock, length - 1)
                except TimeoutError:
                    break
                if pdu is None or len(pdu) < 1:
                    break
                response = emulator.handle_request(tx_id, unit_id, pdu)
                if response is None:
                    # Fault injection requested silent drop.
                    break
                try:
                    sock.sendall(response)
                except OSError:
                    break
        finally:
            emulator._unregister_client_socket(sock)


class LocalModbusEmulator:
    """Thread-safe loopback-only Modbus TCP meter emulator."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 0,
        mapping: GatewayMapping | None = None,
    ) -> None:
        self._host = ensure_loopback_host(host, purpose="LocalModbusEmulator")
        self._requested_port = int(port)
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._active_sockets: set[socket.socket] = set()
        self._server: _ModbusTCPServer | None = None
        self._thread: threading.Thread | None = None

        # Register banks: {(unit_id, fc): {pdu_address: uint16}}
        self._banks: dict[tuple[int, int], dict[int, int]] = {}
        self._configured_units: set[int] = set()

        # Audit counters
        self.reads_served = 0
        self.rejected_write_attempts = 0
        self.exceptions_sent = 0
        self.connections_accepted = 0

        # Fault-injection hooks for automated testing
        self._response_delay_s = 0.0
        self._drop_next_requests = 0

        self._mapping = mapping
        if mapping is not None:
            self.load_from_mapping(mapping, FoundryLoadProfile().sample(0))

    @property
    def host(self) -> str:
        return self._host

    @property
    def port(self) -> int:
        if self._server is not None:
            return int(self._server.server_address[1])
        return self._requested_port

    def _register_client_socket(self, sock: socket.socket) -> None:
        with self._lock:
            self._active_sockets.add(sock)
            self.connections_accepted += 1

    def _unregister_client_socket(self, sock: socket.socket) -> None:
        with self._lock:
            self._active_sockets.discard(sock)

    def set_registers(
        self,
        unit_id: int,
        function_code: int,
        start_address: int,
        words: list[int],
    ) -> None:
        """Populate 16-bit registers for a unit_id and read function code (FC03/FC04)."""
        if function_code not in ALLOWED_READ_FUNCTION_CODES:
            raise ValueError(f"Emulator banks only support FC03/FC04, got 0x{function_code:02X}")
        with self._lock:
            self._configured_units.add(int(unit_id))
            bank = self._banks.setdefault((int(unit_id), int(function_code)), {})
            for idx, word in enumerate(words):
                bank[int(start_address) + idx] = int(word) & 0xFFFF

    def set_value(
        self,
        unit_id: int,
        function_code: int,
        pdu_address: int,
        value: float,
        data_type: str = "float32_be",
        scale: float = 1.0,
        offset: float = 0.0,
    ) -> None:
        """Encode an engineering value into the corresponding emulator registers."""
        if scale == 0:
            raise ValueError("scale must be non-zero")
        raw_value = (float(value) - float(offset)) / float(scale)
        words = encode_value_to_registers(raw_value, data_type)
        self.set_registers(unit_id, function_code, pdu_address, words)

    def load_from_mapping(
        self,
        mapping: GatewayMapping,
        channel_values: Mapping[str, float],
    ) -> None:
        """Write channel engineering values into all registers defined by a mapping."""
        self._mapping = mapping
        with self._lock:
            for ch_map in mapping.channels:
                if ch_map.channel not in channel_values:
                    continue
                total = float(channel_values[ch_map.channel])
                n_sources = len(ch_map.sources)
                per_source = total / n_sources if ch_map.combine == "sum" else total
                for src in ch_map.sources:
                    self.set_value(
                        unit_id=src.unit_id,
                        function_code=src.function_code,
                        pdu_address=src.pdu_address,
                        value=per_source,
                        data_type=src.data_type,
                        scale=src.scale,
                        offset=src.offset,
                    )

    def update_channels(self, channel_values: Mapping[str, float]) -> None:
        """Update register values for the currently attached mapping."""
        if self._mapping is None:
            raise RuntimeError("No mapping attached; call load_from_mapping() first")
        self.load_from_mapping(self._mapping, channel_values)

    def set_fault_injection(self, response_delay_s: float = 0.0, drop_next_requests: int = 0) -> None:
        """Configure deterministic fault injection for resilience tests."""
        with self._lock:
            self._response_delay_s = max(0.0, float(response_delay_s))
            self._drop_next_requests = max(0, int(drop_next_requests))

    def drop_active_connections(self) -> int:
        """Force-close all active client sockets to simulate a meter/link drop."""
        with self._lock:
            sockets = list(self._active_sockets)
        closed = 0
        for sock in sockets:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
                closed += 1
            except OSError:
                pass
        return closed

    def handle_request(self, tx_id: int, unit_id: int, pdu: bytes) -> bytes | None:
        """Process one Modbus PDU; strictly read-only."""
        with self._lock:
            delay = self._response_delay_s
            if self._drop_next_requests > 0:
                self._drop_next_requests -= 1
                return None

        if delay > 0:
            time.sleep(delay)

        fc = pdu[0]
        if fc not in ALLOWED_READ_FUNCTION_CODES:
            with self._lock:
                if fc in KNOWN_WRITE_FUNCTION_CODES:
                    self.rejected_write_attempts += 1
                self.exceptions_sent += 1
            return encode_exception_response(tx_id, unit_id, fc, EX_ILLEGAL_FUNCTION)

        if len(pdu) != 5:
            with self._lock:
                self.exceptions_sent += 1
            return encode_exception_response(tx_id, unit_id, fc, EX_ILLEGAL_DATA_VALUE)

        start_address, quantity = struct.unpack(">HH", pdu[1:5])
        if not (1 <= quantity <= MAX_MODBUS_REGISTER_COUNT):
            with self._lock:
                self.exceptions_sent += 1
            return encode_exception_response(tx_id, unit_id, fc, EX_ILLEGAL_DATA_VALUE)

        with self._lock:
            if unit_id not in self._configured_units:
                self.exceptions_sent += 1
                return encode_exception_response(tx_id, unit_id, fc, EX_GATEWAY_TARGET_FAILED)
            bank = self._banks.get((unit_id, fc), {})
            words: list[int] = []
            for addr in range(start_address, start_address + quantity):
                if addr not in bank:
                    self.exceptions_sent += 1
                    return encode_exception_response(tx_id, unit_id, fc, EX_ILLEGAL_DATA_ADDRESS)
                words.append(bank[addr])
            self.reads_served += 1
            return encode_read_response(tx_id, unit_id, fc, words)

    def start(self) -> int:
        """Start the loopback TCP server in a background thread and return bound port."""
        if self._server is not None:
            return self.port
        self._stop_event.clear()
        self._server = _ModbusTCPServer((self._host, self._requested_port), self)
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.05},
            name="urjalens-modbus-emulator",
            daemon=True,
        )
        self._thread.start()
        return self.port

    def stop(self) -> None:
        """Stop the emulator and close all sockets cleanly."""
        self._stop_event.set()
        self.drop_active_connections()
        server = self._server
        self._server = None
        if server is not None:
            try:
                server.shutdown()
            finally:
                server.server_close()
        if self._thread is not None:
            self._thread.join(timeout=3.0)
            self._thread = None

    def snapshot(self) -> dict[str, int | str]:
        with self._lock:
            return {
                "host": self._host,
                "port": self.port,
                "read_only": True,
                "configured_units": len(self._configured_units),
                "reads_served": self.reads_served,
                "rejected_write_attempts": self.rejected_write_attempts,
                "exceptions_sent": self.exceptions_sent,
                "connections_accepted": self.connections_accepted,
            }

    def __enter__(self) -> LocalModbusEmulator:
        self.start()
        return self

    def __exit__(self, *exc) -> None:
        self.stop()
