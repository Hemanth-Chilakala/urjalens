"""Thread-safe gateway health model and loopback-only read-only HTTP server."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import http.server
import json
import socketserver
import threading
import time
from typing import Any, Callable

from .constants import ensure_loopback_host


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class MeterEndpointHealth:
    endpoint_id: str
    host: str
    port: int
    connected: bool = False
    last_poll_ok_ts: str | None = None
    last_error: str | None = None
    consecutive_failures: int = 0
    polls_ok: int = 0
    polls_failed: int = 0
    reconnects: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "endpoint_id": self.endpoint_id,
            "endpoint": f"{self.host}:{self.port}",
            "connected": self.connected,
            "last_poll_ok_ts": self.last_poll_ok_ts,
            "last_error": self.last_error,
            "consecutive_failures": self.consecutive_failures,
            "polls_ok": self.polls_ok,
            "polls_failed": self.polls_failed,
            "reconnects": self.reconnects,
        }


@dataclass
class IngestHealth:
    endpoint: str
    reachable: bool | None = None
    auth_error: bool = False
    last_delivery_ts: str | None = None
    last_http_status: int | None = None
    last_error: str | None = None
    consecutive_failures: int = 0
    batches_sent: int = 0
    readings_delivered: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "endpoint": self.endpoint,
            "reachable": self.reachable,
            "auth_error": self.auth_error,
            "last_delivery_ts": self.last_delivery_ts,
            "last_http_status": self.last_http_status,
            "last_error": self.last_error,
            "consecutive_failures": self.consecutive_failures,
            "batches_sent": self.batches_sent,
            "readings_delivered": self.readings_delivered,
        }


class GatewayHealth:
    """Tracks live read-only gateway status across meters, buffer, and ingest."""

    def __init__(
        self,
        gateway_id: str,
        ingest_endpoint: str,
        mapping_name: str = "",
        mapping_status: str = "generic_emulator_unverified",
        verified_against_datasheet: bool = False,
        buffer_stats_provider: Callable[[], dict[str, Any]] | None = None,
        validation_stats_provider: Callable[[], dict[str, Any]] | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self._started_monotonic = time.monotonic()
        self.gateway_id = gateway_id
        self.mapping_name = mapping_name
        self.mapping_status = mapping_status
        self.verified_against_datasheet = verified_against_datasheet
        self._meters: dict[str, MeterEndpointHealth] = {}
        self._ingest = IngestHealth(endpoint=ingest_endpoint)
        self._buffer_stats_provider = buffer_stats_provider
        self._validation_stats_provider = validation_stats_provider
        self._ina219_frames_ok = 0
        self._ina219_frames_rejected = 0

    def register_meter(self, endpoint_id: str, host: str, port: int) -> None:
        with self._lock:
            self._meters[endpoint_id] = MeterEndpointHealth(
                endpoint_id=endpoint_id, host=host, port=port
            )

    def record_meter_poll(
        self,
        endpoint_id: str,
        ok: bool,
        connected: bool,
        reconnects: int = 0,
        error: str | None = None,
    ) -> None:
        with self._lock:
            m = self._meters.get(endpoint_id)
            if m is None:
                return
            m.connected = connected
            m.reconnects = reconnects
            if ok:
                m.polls_ok += 1
                m.consecutive_failures = 0
                m.last_poll_ok_ts = _utc_iso()
                m.last_error = None
            else:
                m.polls_failed += 1
                m.consecutive_failures += 1
                m.last_error = error

    def record_ingest_outcome(
        self,
        kind: str,
        status_code: int | None,
        accepted: int = 0,
        error: str | None = None,
    ) -> None:
        if kind == "empty":
            return
        with self._lock:
            self._ingest.last_http_status = status_code
            if kind == "ok":
                self._ingest.reachable = True
                self._ingest.auth_error = False
                self._ingest.consecutive_failures = 0
                self._ingest.last_delivery_ts = _utc_iso()
                self._ingest.last_error = None
                self._ingest.batches_sent += 1
                self._ingest.readings_delivered += int(accepted)
            elif kind == "auth_error":
                self._ingest.reachable = True
                self._ingest.auth_error = True
                self._ingest.consecutive_failures += 1
                self._ingest.last_error = error
            elif kind == "validation_error":
                self._ingest.reachable = True
                self._ingest.auth_error = False
                self._ingest.last_error = error
                if accepted > 0:
                    self._ingest.batches_sent += 1
                    self._ingest.readings_delivered += int(accepted)
                    self._ingest.last_delivery_ts = _utc_iso()
            else:
                self._ingest.reachable = False
                self._ingest.auth_error = False
                self._ingest.consecutive_failures += 1
                self._ingest.last_error = error

    def record_ina219_frame(self, ok: bool) -> None:
        with self._lock:
            if ok:
                self._ina219_frames_ok += 1
            else:
                self._ina219_frames_rejected += 1

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            buf_stats = self._buffer_stats_provider() if self._buffer_stats_provider else {}
            val_stats = self._validation_stats_provider() if self._validation_stats_provider else {}
            meters = [m.to_dict() for m in self._meters.values()]
            ingest_dict = self._ingest.to_dict()

            pending = int(buf_stats.get("pending", 0))
            all_meters_down = bool(self._meters) and all(
                m.consecutive_failures >= 3 for m in self._meters.values()
            )
            any_meter_failing = any(m.consecutive_failures > 0 for m in self._meters.values())

            if self._ingest.auth_error or all_meters_down:
                status = "error"
            elif (
                any_meter_failing
                or self._ingest.reachable is False
                or pending > 0
                or int(buf_stats.get("dead_letter", 0)) > 0
            ):
                status = "degraded"
            else:
                status = "ok"

            return {
                "status": status,
                "read_only": True,
                "gateway_id": self.gateway_id,
                "mapping_name": self.mapping_name,
                "mapping_status": self.mapping_status,
                "verified_against_datasheet": self.verified_against_datasheet,
                "uptime_s": round(time.monotonic() - self._started_monotonic, 2),
                "meters": meters,
                "ingest": ingest_dict,
                "buffer": buf_stats,
                "validation": val_stats,
                "lab_ina219": {
                    "frames_ok": self._ina219_frames_ok,
                    "frames_rejected": self._ina219_frames_rejected,
                },
            }


class _ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class LocalHealthServer:
    """Loopback-only read-only HTTP server exposing /health, /health/live, and /metrics."""

    def __init__(
        self,
        health: GatewayHealth,
        host: str = "127.0.0.1",
        port: int = 0,
    ) -> None:
        self._host = ensure_loopback_host(host, purpose="LocalHealthServer")
        self._requested_port = int(port)
        self._health = health
        self._server: _ThreadedHTTPServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def host(self) -> str:
        return self._host

    @property
    def port(self) -> int:
        if self._server is not None:
            return int(self._server.server_address[1])
        return self._requested_port

    def start(self) -> int:
        if self._server is not None:
            return self.port
        health = self._health

        class _Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_json(self, code: int, payload: dict[str, Any]) -> None:
                raw = json.dumps(payload, sort_keys=True).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:
                path = self.path.split("?", 1)[0]
                if path == "/health/live":
                    self._send_json(200, {"status": "ok", "read_only": True})
                    return
                if path == "/health":
                    snap = health.snapshot()
                    code = 503 if snap["status"] == "error" else 200
                    self._send_json(code, snap)
                    return
                if path == "/metrics":
                    snap = health.snapshot()
                    buf = snap.get("buffer", {})
                    ing = snap.get("ingest", {})
                    self._send_json(
                        200,
                        {
                            "status": snap["status"],
                            "read_only": True,
                            "uptime_s": snap["uptime_s"],
                            "buffer_pending": buf.get("pending", 0),
                            "buffer_acked": buf.get("acked", 0),
                            "buffer_dead_letter": buf.get("dead_letter", 0),
                            "buffer_dedup_skipped": buf.get("dedup_skipped", 0),
                            "ingest_batches_sent": ing.get("batches_sent", 0),
                            "ingest_readings_delivered": ing.get("readings_delivered", 0),
                        },
                    )
                    return
                self._send_json(404, {"detail": "Not found"})

            def _reject_write(self) -> None:
                self._send_json(405, {"detail": "Health endpoint is strictly read-only (GET only)"})

            do_POST = _reject_write
            do_PUT = _reject_write
            do_PATCH = _reject_write
            do_DELETE = _reject_write

        self._server = _ThreadedHTTPServer((self._host, self._requested_port), _Handler)
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.05},
            name="urjalens-gateway-health",
            daemon=True,
        )
        self._thread.start()
        return self.port

    def stop(self) -> None:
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

    def __enter__(self) -> LocalHealthServer:
        self.start()
        return self

    def __exit__(self, *exc) -> None:
        self.stop()
