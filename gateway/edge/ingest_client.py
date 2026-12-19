"""UrjaLens POST /api/ingest HTTP client (pure Python stdlib, secret-safe).

Wire contract matches ``api/urjalens_api/routes/ingest.py`` and
``api/urjalens_api/schemas.py``:
- ``POST <base>/api/ingest`` (or ``<base>/ingest`` when ``<base>`` ends with ``/api``)
- Header ``X-Api-Key: <key>``
- Body: ``{"gateway_id": "...", "readings": [{"ts": "...", "<channel>": <float>, ...}]}``
- Batch size: 1..2000 rows, finite JSON (``allow_nan=False``).
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Any, Callable, Sequence
import urllib.error
import urllib.request

from .buffer import BufferedRow, DurableBuffer
from .constants import MAX_INGEST_BATCH_ROWS


def normalize_ingest_url(base_url: str) -> str:
    cleaned = (base_url or "").strip().rstrip("/")
    if not cleaned:
        raise ValueError("Ingest base URL must be non-empty")
    if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
        raise ValueError(f"Ingest URL must start with http:// or https://, got {base_url!r}")
    if cleaned.endswith("/api/ingest") or cleaned.endswith("/ingest"):
        return cleaned
    if cleaned.endswith("/api"):
        return f"{cleaned}/ingest"
    return f"{cleaned}/api/ingest"


def redact_secret(text: str, secret: str) -> str:
    if not secret:
        return text
    return text.replace(secret, "[REDACTED]")


@dataclass(frozen=True)
class DeliveryOutcome:
    ok: bool
    status_code: int | None
    kind: str  # "ok" | "transient" | "auth_error" | "validation_error" | "empty"
    accepted: int = 0
    rejected: int = 0
    latest_ts: str | None = None
    provenance: str | None = None
    error: str | None = None


# Optional injectable transport: (url, headers, body_bytes, timeout_s) -> (status_code, body_bytes)
HttpTransport = Callable[[str, dict[str, str], bytes, float], tuple[int, bytes]]


def _urllib_transport(
    url: str,
    headers: dict[str, str],
    body: bytes,
    timeout_s: float,
) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        try:
            payload = exc.read()
        except OSError:
            payload = b""
        return int(exc.code), payload


class IngestClient:
    """Posts validated minute-aligned reading batches to UrjaLens /api/ingest."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        timeout_s: float = 10.0,
        transport: HttpTransport | None = None,
    ) -> None:
        self.endpoint = normalize_ingest_url(base_url)
        self._api_key = api_key or ""
        self.timeout_s = max(0.5, float(timeout_s))
        self._transport = transport or _urllib_transport

    def __repr__(self) -> str:
        return f"IngestClient(endpoint={self.endpoint!r}, api_key='[REDACTED]')"

    def post_readings(
        self,
        gateway_id: str,
        readings: Sequence[dict[str, Any]],
    ) -> DeliveryOutcome:
        """Send one batch (1..2000 rows) to POST /api/ingest."""
        if not readings:
            return DeliveryOutcome(ok=True, status_code=None, kind="empty")
        if len(readings) > MAX_INGEST_BATCH_ROWS:
            raise ValueError(
                f"Batch size {len(readings)} exceeds UrjaLens cap of {MAX_INGEST_BATCH_ROWS}"
            )
        body_obj = {"gateway_id": gateway_id, "readings": list(readings)}
        body_bytes = json.dumps(body_obj, allow_nan=False, separators=(",", ":")).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if self._api_key:
            headers["X-Api-Key"] = self._api_key

        try:
            status, raw = self._transport(self.endpoint, headers, body_bytes, self.timeout_s)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            err = redact_secret(f"{type(exc).__name__}: {exc}", self._api_key)
            return DeliveryOutcome(ok=False, status_code=None, kind="transient", error=err)

        text_body = redact_secret(raw.decode("utf-8", errors="replace"), self._api_key)
        if 200 <= status < 300:
            try:
                parsed = json.loads(text_body) if text_body else {}
            except json.JSONDecodeError:
                parsed = {}
            return DeliveryOutcome(
                ok=True,
                status_code=status,
                kind="ok",
                accepted=int(parsed.get("accepted", len(readings))),
                rejected=int(parsed.get("rejected", 0)),
                latest_ts=parsed.get("latest_ts"),
                provenance=parsed.get("provenance"),
            )
        if status in (401, 403):
            return DeliveryOutcome(
                ok=False,
                status_code=status,
                kind="auth_error",
                error=f"HTTP {status}: {text_body[:240]}",
            )
        if status in (400, 413, 422):
            return DeliveryOutcome(
                ok=False,
                status_code=status,
                kind="validation_error",
                error=f"HTTP {status}: {text_body[:240]}",
            )
        return DeliveryOutcome(
            ok=False,
            status_code=status,
            kind="transient",
            error=f"HTTP {status}: {text_body[:240]}",
        )

    def drain_buffer(
        self,
        buffer: DurableBuffer,
        gateway_id: str,
        batch_size: int = 60,
        now_epoch: float | None = None,
    ) -> DeliveryOutcome:
        """Deliver one due batch from ``DurableBuffer`` and update row states safely.

        - ``2xx`` -> marks rows ``acked``.
        - ``401/403`` -> preserves rows as ``pending`` with backoff (never discards on auth error).
        - ``422`` on multi-row batch -> isolates rows one-by-one so valid rows still succeed
          and only genuinely rejected rows move to ``dead_letter``.
        - ``5xx`` / network failure -> keeps rows ``pending`` with exponential backoff.
        """
        rows: list[BufferedRow] = buffer.fetch_due_batch(
            limit=batch_size,
            now_epoch=now_epoch,
            gateway_id=gateway_id,
        )
        if not rows:
            return DeliveryOutcome(ok=True, status_code=None, kind="empty")

        outcome = self.post_readings(gateway_id, [r.to_ingest_row() for r in rows])
        row_ids = [r.id for r in rows]

        if outcome.ok:
            buffer.mark_acked(row_ids)
            return outcome

        if outcome.kind == "validation_error":
            if len(rows) == 1:
                buffer.mark_dead_letter(row_ids, outcome.error or "HTTP 422 validation error")
                return outcome
            # Isolate failing rows individually so one bad timestamp does not stall valid rows.
            total_accepted = 0
            total_dead = 0
            latest_ts: str | None = None
            last_err = outcome.error
            for single in rows:
                sub = self.post_readings(gateway_id, [single.to_ingest_row()])
                if sub.ok:
                    buffer.mark_acked([single.id])
                    total_accepted += sub.accepted
                    latest_ts = sub.latest_ts or single.ts
                elif sub.kind == "validation_error":
                    buffer.mark_dead_letter([single.id], sub.error or "HTTP 422 validation error")
                    total_dead += 1
                    last_err = sub.error
                else:
                    buffer.mark_retry([single.id], sub.error or "Transient error", now_epoch=now_epoch)
                    last_err = sub.error
            return DeliveryOutcome(
                ok=(total_dead == 0 and total_accepted > 0),
                status_code=200 if total_dead == 0 else outcome.status_code,
                kind="ok" if total_dead == 0 else "validation_error",
                accepted=total_accepted,
                rejected=total_dead,
                latest_ts=latest_ts,
                error=last_err if total_dead > 0 else None,
            )

        buffer.mark_retry(row_ids, outcome.error or outcome.kind, now_epoch=now_epoch)
        return outcome
