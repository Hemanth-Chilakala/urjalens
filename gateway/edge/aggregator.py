"""Sub-minute sample accumulator emitting minute-aligned UrjaLens ingest rows.

Enforces the exact constraints of ``api/urjalens_api/schemas.py``:
- Timezone-aware ISO-8601 ``ts`` aligned to whole minutes (second=0, microsecond=0).
- Future minutes are never emitted.
- Finite numeric channel values strictly in [0, 5000] for valid ``ALL_CHANNELS``.
- Explicit per-channel negative-value policy (e.g., reject by default, or clamp
  leading negative ``incomer_kvar`` to 0.0 while tracking clamped counts).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, tzinfo
import math
import threading
from typing import Any, Mapping

from .constants import (
    ALL_CHANNEL_SET,
    IST,
    MAX_CHANNEL_VALUE,
    MIN_CHANNEL_VALUE,
)


def floor_minute(ts: datetime, tz: tzinfo = IST) -> datetime:
    """Convert an aware datetime to ``tz`` and floor it to the start of its minute."""
    if not isinstance(ts, datetime) or ts.tzinfo is None or ts.utcoffset() is None:
        raise ValueError("Timestamps must be timezone-aware datetime objects")
    localized = ts.astimezone(tz)
    return localized.replace(second=0, microsecond=0)


@dataclass
class ValidationStats:
    samples_accepted: int = 0
    clamped_values: int = 0
    rejected_values: int = 0
    clamped_by_channel: dict[str, int] = field(default_factory=dict)
    rejected_by_reason: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "samples_accepted": self.samples_accepted,
            "clamped_values": self.clamped_values,
            "rejected_values": self.rejected_values,
            "clamped_by_channel": dict(self.clamped_by_channel),
            "rejected_by_reason": dict(self.rejected_by_reason),
        }


class MinuteAggregator:
    """Accumulates sub-minute samples and emits minute-mean UrjaLens ingest rows."""

    def __init__(
        self,
        tz: tzinfo = IST,
        negative_policies: Mapping[str, str] | None = None,
        round_digits: int = 6,
    ) -> None:
        self._tz = tz
        self._negative_policies = dict(negative_policies or {})
        self._round_digits = int(round_digits)
        self._lock = threading.RLock()
        # {bucket_ts: {channel: [sum, count]}}
        self._buckets: dict[datetime, dict[str, list[float | int]]] = {}
        self._stats = ValidationStats()

    def _reject(self, reason: str) -> None:
        self._stats.rejected_values += 1
        self._stats.rejected_by_reason[reason] = self._stats.rejected_by_reason.get(reason, 0) + 1

    def add_sample(self, ts: datetime, values: Mapping[str, float]) -> dict[str, float]:
        """Validate and accumulate a sub-minute sample; returns accepted channel values."""
        bucket_ts = floor_minute(ts, self._tz)
        accepted: dict[str, float] = {}
        with self._lock:
            bucket = self._buckets.setdefault(bucket_ts, {})
            for channel, raw in values.items():
                if channel not in ALL_CHANNEL_SET:
                    self._reject("unknown_channel")
                    continue
                if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
                    self._reject("non_finite")
                    continue
                val = float(raw)
                if val < MIN_CHANNEL_VALUE:
                    policy = self._negative_policies.get(channel, "reject")
                    if policy == "clamp_zero":
                        val = 0.0
                        self._stats.clamped_values += 1
                        self._stats.clamped_by_channel[channel] = (
                            self._stats.clamped_by_channel.get(channel, 0) + 1
                        )
                    else:
                        self._reject("negative")
                        continue
                if val > MAX_CHANNEL_VALUE:
                    self._reject("above_max")
                    continue

                entry = bucket.get(channel)
                if entry is None:
                    bucket[channel] = [val, 1]
                else:
                    entry[0] = float(entry[0]) + val
                    entry[1] = int(entry[1]) + 1
                accepted[channel] = val

            if not bucket:
                self._buckets.pop(bucket_ts, None)
            elif accepted:
                self._stats.samples_accepted += 1
        return accepted

    def flush_closed(self, now: datetime) -> list[dict[str, Any]]:
        """Emit and clear all minute buckets strictly earlier than ``floor_minute(now)``."""
        return self.flush_up_to(now, include_current=False)

    def flush_up_to(self, now: datetime, include_current: bool = False) -> list[dict[str, Any]]:
        """Emit minute buckets <= cutoff (if include_current) or < cutoff; never emits future."""
        cutoff = floor_minute(now, self._tz)
        emitted: list[dict[str, Any]] = []
        with self._lock:
            eligible = [
                ts
                for ts in sorted(self._buckets)
                if (ts <= cutoff if include_current else ts < cutoff)
            ]
            for ts in eligible:
                channels = self._buckets.pop(ts)
                if not channels:
                    continue
                row: dict[str, Any] = {"ts": ts.isoformat()}
                for ch, (total, count) in sorted(channels.items()):
                    mean_val = round(float(total) / int(count), self._round_digits)
                    # Guard against rounding ever pushing outside [0, 5000].
                    mean_val = min(MAX_CHANNEL_VALUE, max(MIN_CHANNEL_VALUE, mean_val))
                    row[ch] = mean_val
                emitted.append(row)
        return emitted

    def pending_buckets(self) -> int:
        with self._lock:
            return len(self._buckets)

    def stats(self) -> dict[str, Any]:
        with self._lock:
            return self._stats.to_dict()
