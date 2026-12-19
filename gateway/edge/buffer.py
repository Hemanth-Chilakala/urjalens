"""Durable SQLite WAL store-and-forward buffer with deterministic deduplication.

Survives backend outages and gateway process crashes/restarts without losing
buffered readings or duplicating already-delivered minutes.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import random
import sqlite3
import threading
import time
from typing import Any, Sequence

from .constants import (
    ALL_CHANNEL_SET,
    MAX_CHANNEL_VALUE,
    MAX_GATEWAY_ID_LEN,
    MAX_INGEST_BATCH_ROWS,
    MIN_CHANNEL_VALUE,
)
from .modbus_client import BackoffPolicy


@dataclass(frozen=True)
class EnqueueResult:
    action: str  # "enqueued" | "merged" | "duplicate"
    row_id: int
    dedup_key: str


@dataclass(frozen=True)
class BufferedRow:
    id: int
    dedup_key: str
    gateway_id: str
    ts: str
    ts_epoch: int
    channels: dict[str, float]
    payload_hash: str
    attempts: int

    def to_ingest_row(self) -> dict[str, Any]:
        return {"ts": self.ts, **self.channels}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_minute_ts(ts_str: str) -> tuple[str, int]:
    if not isinstance(ts_str, str) or not ts_str.strip():
        raise ValueError("Reading requires non-empty ISO timestamp 'ts'")
    try:
        dt = datetime.fromisoformat(ts_str)
    except ValueError as exc:
        raise ValueError(f"Invalid ISO timestamp {ts_str!r}") from exc
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError(f"Timestamp must be timezone-aware: {ts_str!r}")
    if dt.second != 0 or dt.microsecond != 0:
        raise ValueError(f"Timestamp must be aligned to a whole minute: {ts_str!r}")
    return dt.isoformat(), int(dt.timestamp())


def _canonical_channels(row: dict[str, Any]) -> dict[str, float]:
    channels: dict[str, float] = {}
    for key, val in row.items():
        if key == "ts":
            continue
        if key not in ALL_CHANNEL_SET:
            raise ValueError(f"Unknown UrjaLens channel: {key!r}")
        if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
            raise ValueError(f"Channel {key!r} value must be a finite number, got {val!r}")
        fval = float(val)
        if not (MIN_CHANNEL_VALUE <= fval <= MAX_CHANNEL_VALUE):
            raise ValueError(
                f"Channel {key!r} value {fval} outside [{MIN_CHANNEL_VALUE}, {MAX_CHANNEL_VALUE}]"
            )
        channels[key] = fval
    if not channels:
        raise ValueError("Reading must contain at least one channel alongside 'ts'")
    return dict(sorted(channels.items()))


def _hash_channels(channels: dict[str, float]) -> str:
    canonical = json.dumps(channels, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class DurableBuffer:
    """Thread-safe SQLite WAL store-and-forward queue with deduplication."""

    def __init__(
        self,
        db_path: str | os.PathLike[str],
        max_pending_rows: int = 100_000,
        max_acked_rows: int = 10_000,
        retry_backoff: BackoffPolicy | None = None,
        rng: random.Random | None = None,
    ) -> None:
        self.db_path = str(db_path)
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self.max_pending_rows = max(1, int(max_pending_rows))
        self.max_acked_rows = max(1, int(max_acked_rows))
        self.retry_backoff = retry_backoff or BackoffPolicy(base_s=1.0, max_s=60.0, factor=2.0)
        self._rng = rng
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=FULL")
        self._conn.execute("PRAGMA busy_timeout=5000")
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS buffered_readings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    dedup_key TEXT NOT NULL UNIQUE,
                    gateway_id TEXT NOT NULL,
                    ts TEXT NOT NULL,
                    ts_epoch INTEGER NOT NULL,
                    channels_json TEXT NOT NULL,
                    payload_hash TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_retry_at REAL NOT NULL DEFAULT 0.0,
                    last_error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_buffered_status_due
                    ON buffered_readings(status, next_retry_at, ts_epoch, id);
                CREATE TABLE IF NOT EXISTS buffer_meta (
                    key TEXT PRIMARY KEY,
                    value INTEGER NOT NULL
                );
                """
            )
            for key in ("dedup_skipped", "evicted_rows"):
                self._conn.execute(
                    "INSERT OR IGNORE INTO buffer_meta(key, value) VALUES (?, 0)",
                    (key,),
                )

    def _inc_meta_locked(self, key: str, delta: int = 1) -> None:
        if delta <= 0:
            return
        self._conn.execute(
            "UPDATE buffer_meta SET value = value + ? WHERE key = ?",
            (int(delta), key),
        )

    def enqueue(self, gateway_id: str, row: dict[str, Any]) -> EnqueueResult:
        """Persist a minute reading durably, deduplicating or merging partial channels."""
        if not isinstance(gateway_id, str) or not (1 <= len(gateway_id.strip()) <= MAX_GATEWAY_ID_LEN):
            raise ValueError(f"gateway_id must be 1..{MAX_GATEWAY_ID_LEN} characters")
        gw_id = gateway_id.strip()
        ts_iso, ts_epoch = _parse_minute_ts(row.get("ts"))
        channels = _canonical_channels(row)
        dedup_key = f"{gw_id}|{ts_epoch}"
        now_iso = _utc_now_iso()

        with self._lock, self._conn:
            existing = self._conn.execute(
                "SELECT id, channels_json, payload_hash, status FROM buffered_readings WHERE dedup_key = ?",
                (dedup_key,),
            ).fetchone()

            if existing is not None:
                prev_channels = json.loads(existing["channels_json"])
                merged = dict(sorted({**prev_channels, **channels}.items()))
                merged_hash = _hash_channels(merged)
                if merged_hash == existing["payload_hash"]:
                    self._inc_meta_locked("dedup_skipped", 1)
                    return EnqueueResult(
                        action="duplicate",
                        row_id=int(existing["id"]),
                        dedup_key=dedup_key,
                    )
                self._conn.execute(
                    """
                    UPDATE buffered_readings
                    SET ts = ?, channels_json = ?, payload_hash = ?,
                        status = 'pending', next_retry_at = 0.0, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        ts_iso,
                        json.dumps(merged, sort_keys=True, separators=(",", ":")),
                        merged_hash,
                        now_iso,
                        int(existing["id"]),
                    ),
                )
                return EnqueueResult(
                    action="merged",
                    row_id=int(existing["id"]),
                    dedup_key=dedup_key,
                )

            payload_hash = _hash_channels(channels)
            cursor = self._conn.execute(
                """
                INSERT INTO buffered_readings(
                    dedup_key, gateway_id, ts, ts_epoch, channels_json, payload_hash,
                    status, attempts, next_retry_at, last_error, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, 0.0, NULL, ?, ?)
                """,
                (
                    dedup_key,
                    gw_id,
                    ts_iso,
                    ts_epoch,
                    json.dumps(channels, sort_keys=True, separators=(",", ":")),
                    payload_hash,
                    now_iso,
                    now_iso,
                ),
            )
            row_id = int(cursor.lastrowid)
            self._enforce_pending_cap_locked()
            return EnqueueResult(action="enqueued", row_id=row_id, dedup_key=dedup_key)

    def _enforce_pending_cap_locked(self) -> None:
        count = int(
            self._conn.execute(
                "SELECT COUNT(*) FROM buffered_readings WHERE status = 'pending'"
            ).fetchone()[0]
        )
        excess = count - self.max_pending_rows
        if excess <= 0:
            return
        self._conn.execute(
            """
            DELETE FROM buffered_readings
            WHERE id IN (
                SELECT id FROM buffered_readings
                WHERE status = 'pending'
                ORDER BY ts_epoch ASC, id ASC
                LIMIT ?
            )
            """,
            (excess,),
        )
        self._inc_meta_locked("evicted_rows", excess)

    def _prune_acked_locked(self) -> None:
        count = int(
            self._conn.execute(
                "SELECT COUNT(*) FROM buffered_readings WHERE status = 'acked'"
            ).fetchone()[0]
        )
        excess = count - self.max_acked_rows
        if excess <= 0:
            return
        self._conn.execute(
            """
            DELETE FROM buffered_readings
            WHERE id IN (
                SELECT id FROM buffered_readings
                WHERE status = 'acked'
                ORDER BY ts_epoch ASC, id ASC
                LIMIT ?
            )
            """,
            (excess,),
        )

    def fetch_due_batch(
        self,
        limit: int = 60,
        now_epoch: float | None = None,
        gateway_id: str | None = None,
    ) -> list[BufferedRow]:
        """Return up to ``limit`` due pending rows in chronological order."""
        bounded = max(1, min(int(limit), MAX_INGEST_BATCH_ROWS))
        now_val = time.time() if now_epoch is None else float(now_epoch)
        with self._lock:
            if gateway_id is not None:
                rows = self._conn.execute(
                    """
                    SELECT id, dedup_key, gateway_id, ts, ts_epoch, channels_json, payload_hash, attempts
                    FROM buffered_readings
                    WHERE status = 'pending' AND gateway_id = ? AND next_retry_at <= ?
                    ORDER BY ts_epoch ASC, id ASC
                    LIMIT ?
                    """,
                    (gateway_id, now_val, bounded),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT id, dedup_key, gateway_id, ts, ts_epoch, channels_json, payload_hash, attempts
                    FROM buffered_readings
                    WHERE status = 'pending' AND next_retry_at <= ?
                    ORDER BY ts_epoch ASC, id ASC
                    LIMIT ?
                    """,
                    (now_val, bounded),
                ).fetchall()
        return [
            BufferedRow(
                id=int(r["id"]),
                dedup_key=str(r["dedup_key"]),
                gateway_id=str(r["gateway_id"]),
                ts=str(r["ts"]),
                ts_epoch=int(r["ts_epoch"]),
                channels=json.loads(r["channels_json"]),
                payload_hash=str(r["payload_hash"]),
                attempts=int(r["attempts"]),
            )
            for r in rows
        ]

    def mark_acked(self, row_ids: Sequence[int]) -> int:
        if not row_ids:
            return 0
        now_iso = _utc_now_iso()
        ids = [int(i) for i in row_ids]
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._conn:
            cur = self._conn.execute(
                f"""
                UPDATE buffered_readings
                SET status = 'acked', last_error = NULL, updated_at = ?
                WHERE id IN ({placeholders})
                """,
                [now_iso, *ids],
            )
            self._prune_acked_locked()
            return int(cur.rowcount)

    def mark_retry(
        self,
        row_ids: Sequence[int],
        error: str,
        now_epoch: float | None = None,
    ) -> float:
        """Increment retry attempts and schedule exponential backoff for failed rows."""
        if not row_ids:
            return 0.0
        now_val = time.time() if now_epoch is None else float(now_epoch)
        now_iso = _utc_now_iso()
        sanitized = str(error)[:400]
        ids = [int(i) for i in row_ids]
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._conn:
            max_attempts_row = self._conn.execute(
                f"SELECT COALESCE(MAX(attempts), 0) FROM buffered_readings WHERE id IN ({placeholders})",
                ids,
            ).fetchone()
            next_attempt = int(max_attempts_row[0]) + 1
            delay = self.retry_backoff.delay_for(next_attempt, self._rng)
            next_retry_at = now_val + delay
            self._conn.execute(
                f"""
                UPDATE buffered_readings
                SET attempts = attempts + 1,
                    next_retry_at = ?,
                    last_error = ?,
                    updated_at = ?
                WHERE id IN ({placeholders}) AND status = 'pending'
                """,
                [next_retry_at, sanitized, now_iso, *ids],
            )
            return delay

    def mark_dead_letter(self, row_ids: Sequence[int], error: str) -> int:
        if not row_ids:
            return 0
        now_iso = _utc_now_iso()
        sanitized = str(error)[:400]
        ids = [int(i) for i in row_ids]
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._conn:
            cur = self._conn.execute(
                f"""
                UPDATE buffered_readings
                SET status = 'dead_letter', attempts = attempts + 1,
                    last_error = ?, updated_at = ?
                WHERE id IN ({placeholders})
                """,
                [sanitized, now_iso, *ids],
            )
            return int(cur.rowcount)

    def stats(self) -> dict[str, Any]:
        with self._lock:
            counts = {"pending": 0, "acked": 0, "dead_letter": 0}
            for row in self._conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM buffered_readings GROUP BY status"
            ):
                counts[str(row["status"])] = int(row["cnt"])
            bounds = self._conn.execute(
                """
                SELECT MIN(ts) AS oldest_ts, MAX(ts) AS newest_ts
                FROM buffered_readings
                WHERE status = 'pending'
                """
            ).fetchone()
            meta = {
                str(r["key"]): int(r["value"])
                for r in self._conn.execute("SELECT key, value FROM buffer_meta")
            }
            return {
                "pending": counts["pending"],
                "acked": counts["acked"],
                "dead_letter": counts["dead_letter"],
                "dedup_skipped": meta.get("dedup_skipped", 0),
                "evicted": meta.get("evicted_rows", 0),
                "oldest_pending_ts": bounds["oldest_ts"] if bounds else None,
                "newest_pending_ts": bounds["newest_ts"] if bounds else None,
                "db_path": self.db_path,
            }

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> DurableBuffer:
        return self

    def __exit__(self, *exc) -> None:
        self.close()
