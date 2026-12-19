"""Tests for durable SQLite WAL buffering, crash survival, deduplication, and caps."""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from gateway.edge.buffer import DurableBuffer
from gateway.edge.modbus_client import BackoffPolicy


class TestDurableBufferAndDedup(unittest.TestCase):
    def test_persists_across_restart_and_deduplicates_across_tz_formats(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "buffer.sqlite"
            row_ist = {"ts": "2026-11-28T14:30:00+05:30", "furnace": 1120.5, "office": 10.0}
            # Exact same UTC instant written in UTC offset format.
            row_utc = {"ts": "2026-11-28T09:00:00+00:00", "furnace": 1120.5, "office": 10.0}

            with DurableBuffer(db_path) as buf:
                r1 = buf.enqueue("gw-1", row_ist)
                self.assertEqual(r1.action, "enqueued")
                r2 = buf.enqueue("gw-1", row_utc)
                self.assertEqual(r2.action, "duplicate")
                self.assertEqual(buf.stats()["pending"], 1)
                self.assertEqual(buf.stats()["dedup_skipped"], 1)

            # Reopen SQLite file to simulate process crash/restart.
            with DurableBuffer(db_path) as buf2:
                due = buf2.fetch_due_batch(limit=10)
                self.assertEqual(len(due), 1)
                self.assertEqual(due[0].channels, {"furnace": 1120.5, "office": 10.0})
                buf2.mark_acked([due[0].id])
                # Already-acked identical minute is still deduplicated.
                r3 = buf2.enqueue("gw-1", row_ist)
                self.assertEqual(r3.action, "duplicate")
                self.assertEqual(buf2.stats()["pending"], 0)
                self.assertEqual(buf2.stats()["acked"], 1)
                self.assertEqual(buf2.stats()["dedup_skipped"], 2)

    def test_partial_channel_merge_and_backoff_retry_and_dead_letter(self) -> None:
        backoff = BackoffPolicy(base_s=2.0, max_s=10.0, factor=2.0, jitter_ratio=0.0)
        with DurableBuffer(":memory:", retry_backoff=backoff) as buf:
            ts = "2026-11-28T14:31:00+05:30"
            r1 = buf.enqueue("gw-1", {"ts": ts, "furnace": 900.0})
            self.assertEqual(r1.action, "enqueued")
            r2 = buf.enqueue("gw-1", {"ts": ts, "office": 12.0})
            self.assertEqual(r2.action, "merged")

            batch = buf.fetch_due_batch(limit=10, now_epoch=1000.0)
            self.assertEqual(len(batch), 1)
            self.assertEqual(batch[0].channels, {"furnace": 900.0, "office": 12.0})

            delay1 = buf.mark_retry([batch[0].id], "HTTP 503", now_epoch=1000.0)
            self.assertEqual(delay1, 2.0)
            self.assertEqual(buf.fetch_due_batch(limit=10, now_epoch=1001.5), [])
            due_again = buf.fetch_due_batch(limit=10, now_epoch=1002.5)
            self.assertEqual(len(due_again), 1)
            self.assertEqual(due_again[0].attempts, 1)

            delay2 = buf.mark_retry([batch[0].id], "HTTP 503", now_epoch=1002.5)
            self.assertEqual(delay2, 4.0)

            buf.mark_dead_letter([batch[0].id], "HTTP 422 bad range")
            self.assertEqual(buf.stats()["pending"], 0)
            self.assertEqual(buf.stats()["dead_letter"], 1)

    def test_fifo_eviction_and_validation_guards(self) -> None:
        with DurableBuffer(":memory:", max_pending_rows=3, max_acked_rows=2) as buf:
            for minute in range(5):
                buf.enqueue("gw-1", {"ts": f"2026-11-28T14:0{minute}:00+05:30", "office": float(minute)})
            stats = buf.stats()
            self.assertEqual(stats["pending"], 3)
            self.assertEqual(stats["evicted"], 2)
            # Oldest 2 minutes (00, 01) evicted; newest 3 (02, 03, 04) retained.
            kept = [r.ts for r in buf.fetch_due_batch(limit=10)]
            self.assertEqual(
                kept,
                [
                    "2026-11-28T14:02:00+05:30",
                    "2026-11-28T14:03:00+05:30",
                    "2026-11-28T14:04:00+05:30",
                ],
            )
            buf.mark_acked([r.id for r in buf.fetch_due_batch(limit=10)])
            self.assertEqual(buf.stats()["acked"], 2)

            bad_rows = [
                {"ts": "2026-11-28T14:00:00", "office": 1.0},            # naive
                {"ts": "2026-11-28T14:00:15+05:30", "office": 1.0},      # not minute aligned
                {"ts": "2026-11-28T14:00:00+05:30", "unknown": 1.0},     # unknown channel
                {"ts": "2026-11-28T14:00:00+05:30", "office": -0.5},     # negative
                {"ts": "2026-11-28T14:00:00+05:30", "office": 5000.1},   # > 5000
                {"ts": "2026-11-28T14:00:00+05:30", "office": True},     # bool
                {"ts": "2026-11-28T14:00:00+05:30", "office": float("nan")},
            ]
            for bad in bad_rows:
                with self.assertRaises(ValueError):
                    buf.enqueue("gw-1", bad)


if __name__ == "__main__":
    unittest.main()
