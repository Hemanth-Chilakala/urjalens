"""Strictly read-only, explicitly configured Modbus TCP client with auto-reconnect.

Design invariants:
- Connects ONLY to the explicitly configured ``EndpointConfig`` (host, port).
  No subnet discovery, no port scanning, no unit-ID probing.
- Permits ONLY FC03 (Read Holding Registers) and FC04 (Read Input Registers).
  Any other function code raises ``ReadOnlyViolationError`` before touching any socket.
- Maintains a persistent TCP connection per endpoint with exponential backoff
  and clean recovery when the remote meter or Panel Server drops a socket.
"""

from __future__ import annotations

from dataclasses import dataclass
import random
import socket
import threading
import time

from .mapping import EndpointConfig, RegisterSource
from .modbus_protocol import (
    MBAP_HEADER_LEN,
    ModbusExceptionError,
    ModbusProtocolError,
    assert_read_only_fc,
    decode_mbap_header,
    decode_read_response,
    decode_registers_to_value,
    encode_read_request,
)


@dataclass(frozen=True)
class BackoffPolicy:
    base_s: float = 0.5
    max_s: float = 30.0
    factor: float = 2.0
    jitter_ratio: float = 0.1

    def delay_for(self, failure_count: int, rng: random.Random | None = None) -> float:
        """Compute bounded exponential backoff delay in seconds."""
        if failure_count <= 0:
            return 0.0
        raw = min(self.max_s, self.base_s * (self.factor ** (failure_count - 1)))
        if self.jitter_ratio <= 0:
            return raw
        gen = rng or random
        span = raw * self.jitter_ratio
        return max(0.0, raw + gen.uniform(-span, span))


class ModbusConnectionError(OSError):
    """Raised when a Modbus TCP connection cannot be established or is in backoff."""


def _recv_exact(sock: socket.socket, count: int) -> bytes:
    chunks: list[bytes] = []
    remaining = count
    while remaining > 0:
        chunk = sock.recv(remaining)
        if not chunk:
            raise ConnectionResetError("Remote Modbus endpoint closed the connection")
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


class ReadOnlyModbusClient:
    """Explicitly configured read-only Modbus TCP client."""

    def __init__(
        self,
        endpoint: EndpointConfig,
        backoff: BackoffPolicy | None = None,
        rng: random.Random | None = None,
    ) -> None:
        self.endpoint = endpoint
        self.backoff = backoff or BackoffPolicy()
        self._rng = rng
        self._lock = threading.RLock()
        self._sock: socket.socket | None = None
        self._has_connected_once = False
        self._tx_id = 0
        self._consecutive_failures = 0
        self._next_connect_at = 0.0
        self.reconnects = 0
        self.reads_ok = 0
        self.reads_failed = 0
        self.last_error: str | None = None

    @property
    def connected(self) -> bool:
        with self._lock:
            return self._sock is not None

    @property
    def consecutive_failures(self) -> int:
        with self._lock:
            return self._consecutive_failures

    def _next_tx_id(self) -> int:
        self._tx_id = (self._tx_id % 0xFFFF) + 1
        return self._tx_id

    def _close_socket_locked(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def close(self) -> None:
        with self._lock:
            self._close_socket_locked()

    def _ensure_connected_locked(self, now: float | None = None, force: bool = False) -> socket.socket:
        if self._sock is not None:
            return self._sock
        current = time.monotonic() if now is None else now
        if not force and current < self._next_connect_at:
            wait = self._next_connect_at - current
            raise ModbusConnectionError(
                f"Endpoint {self.endpoint.id} ({self.endpoint.host}:{self.endpoint.port}) "
                f"in reconnect backoff ({wait:.2f}s remaining)"
            )
        try:
            sock = socket.create_connection(
                (self.endpoint.host, self.endpoint.port),
                timeout=self.endpoint.timeout_s,
            )
            sock.settimeout(self.endpoint.timeout_s)
            self._sock = sock
            if self._has_connected_once:
                self.reconnects += 1
            self._has_connected_once = True
            self._consecutive_failures = 0
            self._next_connect_at = 0.0
            self.last_error = None
            return sock
        except OSError as exc:
            self._record_failure_locked(str(exc), current)
            raise ModbusConnectionError(
                f"Failed to connect to {self.endpoint.id} "
                f"({self.endpoint.host}:{self.endpoint.port}): {exc}"
            ) from exc

    def _record_failure_locked(self, error: str, now: float | None = None) -> None:
        current = time.monotonic() if now is None else now
        self._consecutive_failures += 1
        self.reads_failed += 1
        self.last_error = error
        delay = self.backoff.delay_for(self._consecutive_failures, self._rng)
        self._next_connect_at = current + delay

    def _exchange_once_locked(
        self,
        sock: socket.socket,
        unit_id: int,
        function_code: int,
        start_address: int,
        quantity: int,
    ) -> list[int]:
        tx_id = self._next_tx_id()
        frame = encode_read_request(tx_id, unit_id, function_code, start_address, quantity)
        sock.sendall(frame)
        header = _recv_exact(sock, MBAP_HEADER_LEN)
        _, _, length, _ = decode_mbap_header(header)
        pdu = _recv_exact(sock, length - 1)
        return decode_read_response(tx_id, unit_id, function_code, quantity, header, pdu)

    def read_registers(
        self,
        unit_id: int,
        function_code: int,
        start_address: int,
        quantity: int,
    ) -> list[int]:
        """Read 16-bit registers using strictly whitelisted FC03 or FC04."""
        fc = assert_read_only_fc(function_code)
        with self._lock:
            was_connected = self._sock is not None
            sock = self._ensure_connected_locked()
            try:
                words = self._exchange_once_locked(sock, unit_id, fc, start_address, quantity)
                self.reads_ok += 1
                self.last_error = None
                return words
            except ModbusExceptionError as exc:
                # Server is reachable and returned a Modbus exception; keep socket open.
                self.reads_failed += 1
                self.last_error = str(exc)
                raise
            except (OSError, ModbusProtocolError) as exc:
                # Stale or dropped TCP socket: close and retry once on a fresh socket if
                # we were previously connected so transient drops recover seamlessly.
                self._close_socket_locked()
                if was_connected:
                    try:
                        fresh = self._ensure_connected_locked(force=True)
                        words = self._exchange_once_locked(
                            fresh, unit_id, fc, start_address, quantity
                        )
                        self.reads_ok += 1
                        self.last_error = None
                        return words
                    except ModbusExceptionError as retry_exc:
                        self.reads_failed += 1
                        self.last_error = str(retry_exc)
                        raise
                    except (OSError, ModbusProtocolError) as retry_exc:
                        self._close_socket_locked()
                        self._record_failure_locked(str(retry_exc))
                        raise ModbusConnectionError(
                            f"Modbus read failed after reconnect on {self.endpoint.id}: {retry_exc}"
                        ) from retry_exc

                self._record_failure_locked(str(exc))
                raise ModbusConnectionError(
                    f"Modbus read failed on {self.endpoint.id}: {exc}"
                ) from exc

    def read_source(self, source: RegisterSource) -> float:
        """Read and decode a single configured ``RegisterSource`` to an engineering float."""
        words = self.read_registers(
            unit_id=source.unit_id,
            function_code=source.function_code,
            start_address=source.pdu_address,
            quantity=source.word_count,
        )
        return decode_registers_to_value(
            words,
            data_type=source.data_type,
            scale=source.scale,
            offset=source.offset,
        )

    def __enter__(self) -> ReadOnlyModbusClient:
        return self

    def __exit__(self, *exc) -> None:
        self.close()
