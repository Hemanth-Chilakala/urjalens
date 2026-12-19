"""Strict loopback-only mock UrjaLens /api/ingest server for offline tests & demo.

Replicates the exact validation and auth rules of ``api/urjalens_api/routes/ingest.py``
and ``api/urjalens_api/schemas.py`` using only Python's standard library:
- Loopback-only binding (127.0.0.1 / ::1).
- Public-demo guard -> 403.
- Missing server key -> 403; wrong/missing ``X-Api-Key`` -> 401 (constant-time compare).
- Strict schema checks (``extra="forbid"``, no NaN/Inf, ``gateway_id`` 1..120 chars,
  ``readings`` 1..2000 rows, aware minute-aligned ``ts``, known ``ALL_CHANNELS`` only,
  finite values in [0, 5000], no bools, optional ``min_ts`` / ``now_ts`` window check).
- Idempotent partial-channel minute merging identical to the real backend.
- Toggleable outage mode (HTTP 503) for deterministic store-and-forward verification.
"""

from __future__ import annotations

from datetime import datetime
import hmac
import http.server
import json
import math
import socketserver
import threading
from typing import Any

from .constants import (
    ALL_CHANNEL_SET,
    MAX_CHANNEL_VALUE,
    MAX_GATEWAY_ID_LEN,
    MAX_INGEST_BATCH_ROWS,
    MIN_CHANNEL_VALUE,
    ensure_loopback_host,
)


class _ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _reject_nan_constant(val: str) -> Any:
    raise ValueError(f"Non-finite JSON constant not allowed: {val}")


class StrictMockIngestServer:
    """In-process loopback HTTP server mimicking UrjaLens POST /api/ingest."""

    def __init__(
        self,
        api_key: str = "demo-local-ingest-key",
        host: str = "127.0.0.1",
        port: int = 0,
        provenance: str = "simulated",
        public_demo: bool = False,
        min_ts: datetime | None = None,
        now_ts: datetime | None = None,
    ) -> None:
        self._host = ensure_loopback_host(host, purpose="StrictMockIngestServer")
        self._requested_port = int(port)
        self.api_key = api_key
        self.provenance = provenance if provenance in ("simulated", "measured") else "simulated"
        self.public_demo = public_demo
        self.min_ts = min_ts
        self.now_ts = now_ts
        self.outage = False

        self._lock = threading.RLock()
        self._server: _ThreadedHTTPServer | None = None
        self._thread: threading.Thread | None = None

        # Stored merged readings keyed by int UTC epoch seconds -> {"ts": iso, **channels}
        self.readings_by_epoch: dict[int, dict[str, Any]] = {}
        self.requests_received: list[dict[str, Any]] = []
        self.total_accepted_rows = 0

    @property
    def host(self) -> str:
        return self._host

    @property
    def port(self) -> int:
        if self._server is not None:
            return int(self._server.server_address[1])
        return self._requested_port

    @property
    def base_url(self) -> str:
        return f"http://{self._host}:{self.port}"

    def set_outage(self, enabled: bool) -> None:
        with self._lock:
            self.outage = bool(enabled)

    def stored_readings_sorted(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(self.readings_by_epoch[k]) for k in sorted(self.readings_by_epoch)]

    def _validate_and_store(self, raw_body: bytes, header_key: str | None) -> tuple[int, dict[str, Any]]:
        with self._lock:
            if self.outage:
                return 503, {"detail": "Simulated backend outage"}
            if self.public_demo:
                return 403, {"detail": "Ingest is disabled on the public demo"}
            if not self.api_key:
                return 403, {"detail": "Ingest is disabled; configure INGEST_API_KEY"}
            if not header_key or not hmac.compare_digest(header_key.encode(), self.api_key.encode()):
                return 401, {"detail": "Invalid ingest key"}

        try:
            payload = json.loads(raw_body.decode("utf-8"), parse_constant=_reject_nan_constant)
        except Exception as exc:
            return 422, {"detail": f"Invalid JSON: {exc}"}

        if not isinstance(payload, dict):
            return 422, {"detail": "Body must be a JSON object"}
        extra = set(payload) - {"gateway_id", "readings"}
        if extra:
            return 422, {"detail": f"Extra fields forbidden: {sorted(extra)}"}

        gw_id = payload.get("gateway_id")
        if not isinstance(gw_id, str) or not (1 <= len(gw_id) <= MAX_GATEWAY_ID_LEN):
            return 422, {"detail": "Invalid gateway_id"}

        rows = payload.get("readings")
        if not isinstance(rows, list) or not (1 <= len(rows) <= MAX_INGEST_BATCH_ROWS):
            return 422, {"detail": f"readings must have 1..{MAX_INGEST_BATCH_ROWS} rows"}

        parsed_rows: list[tuple[int, str, dict[str, float]]] = []
        for idx, row in enumerate(rows):
            if not isinstance(row, dict) or "ts" not in row or len(row) < 2:
                return 422, {"detail": f"Row {idx} needs ts and at least one channel"}
            unknown = set(row) - {"ts", *ALL_CHANNEL_SET}
            if unknown:
                return 422, {"detail": f"Unknown channel(s): {sorted(unknown)}"}
            ts_raw = row["ts"]
            if not isinstance(ts_raw, str):
                return 422, {"detail": "Invalid timestamp"}
            try:
                dt = datetime.fromisoformat(ts_raw)
            except ValueError:
                return 422, {"detail": "Invalid timestamp"}
            if dt.tzinfo is None or dt.utcoffset() is None or dt.second != 0 or dt.microsecond != 0:
                return 422, {"detail": "ts must be timezone-aware and aligned to a minute"}
            if self.now_ts is not None and dt > self.now_ts:
                return 422, {"detail": "Readings must lie in the visible demo range (future rejected)"}
            if self.min_ts is not None and dt < self.min_ts:
                return 422, {"detail": "Readings must lie in the visible demo range (before start)"}

            channels: dict[str, float] = {}
            for key, val in row.items():
                if key == "ts":
                    continue
                if (
                    isinstance(val, bool)
                    or not isinstance(val, (int, float))
                    or not math.isfinite(val)
                    or not (MIN_CHANNEL_VALUE <= float(val) <= MAX_CHANNEL_VALUE)
                ):
                    return 422, {"detail": "Channel values must be finite numbers between 0 and 5000"}
                channels[key] = float(val)
            parsed_rows.append((int(dt.timestamp()), dt.isoformat(), channels))

        with self._lock:
            latest_epoch = -1
            latest_ts: str | None = None
            for epoch, iso_ts, channels in parsed_rows:
                existing = self.readings_by_epoch.get(epoch)
                if existing is None:
                    self.readings_by_epoch[epoch] = {"ts": iso_ts, **channels}
                else:
                    existing.update(channels)
                if epoch >= latest_epoch:
                    latest_epoch = epoch
                    latest_ts = iso_ts
            self.total_accepted_rows += len(parsed_rows)
            self.requests_received.append(
                {"gateway_id": gw_id, "row_count": len(parsed_rows), "latest_ts": latest_ts}
            )
            return 200, {
                "accepted": len(parsed_rows),
                "rejected": 0,
                "latest_ts": latest_ts,
                "gateway_id": gw_id,
                "provenance": self.provenance,
            }

    def start(self) -> int:
        if self._server is not None:
            return self.port
        parent = self

        class _Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:
                path = self.path.split("?", 1)[0]
                if path not in ("/api/ingest", "/ingest"):
                    raw = json.dumps({"detail": "Not found"}).encode("utf-8")
                    self.send_response(404)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return

                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length) if length > 0 else b""
                status, response_obj = parent._validate_and_store(body, self.headers.get("X-Api-Key"))
                raw = json.dumps(response_obj).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self._server = _ThreadedHTTPServer((self._host, self._requested_port), _Handler)
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.05},
            name="urjalens-mock-ingest",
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

    def __enter__(self) -> StrictMockIngestServer:
        self.start()
        return self

    def __exit__(self, *exc) -> None:
        self.stop()
