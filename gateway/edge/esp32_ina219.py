"""Safe low-voltage ESP32 + INA219 lab adapter for UrjaLens 2.0.

SAFETY BOUNDARY:
- Intended ONLY for extra-low-voltage DC bench loads (<= 26 V DC INA219 absolute
  maximum; recommended <= 12 V DC / 5 V USB bench loads, <= 3.2 A with 0.1 ohm shunt).
- NEVER connect an INA219 or ESP32 to 230 V / 415 V AC mains or industrial switchgear.
- Strictly read-only: parses passive sensor telemetry NDJSON frames and feeds
  the same MinuteAggregator -> DurableBuffer -> IngestClient pipeline as Modbus TCP.
- Measures DC active power only; does NOT measure AC power factor, reactive power
  (``incomer_kvar``), or harmonics (THD).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
import math
from pathlib import Path
from typing import Any, Iterable, Iterator, TextIO

from .aggregator import MinuteAggregator
from .constants import ALL_CHANNEL_SET, IST, MAX_CHANNEL_VALUE

INA219_SCHEMA = "urjalens.lab.ina219.v1"
INA219_MAX_BUS_V = 26.0          # TI INA219 absolute datasheet bus voltage rating
INA219_MAX_CURRENT_MA = 3200.0   # Typical 0.1 ohm breakout calibration limit


class INA219ValidationError(ValueError):
    """Raised when an ESP32/INA219 telemetry frame fails safety or schema checks."""


@dataclass(frozen=True)
class INA219Frame:
    device_id: str
    seq: int
    bus_v: float
    shunt_mv: float
    current_ma: float
    power_mw: float
    overflow: bool
    ts: datetime | None = None

    @property
    def computed_power_mw(self) -> float:
        return self.bus_v * self.current_ma

    def to_kw(self, bench_scale_factor: float = 1.0) -> float:
        """Convert DC milliwatts to kW (with optional explicit lab bench scaling)."""
        if bench_scale_factor <= 0 or not math.isfinite(bench_scale_factor):
            raise INA219ValidationError(f"bench_scale_factor must be positive finite: {bench_scale_factor}")
        kw = (self.power_mw / 1_000_000.0) * float(bench_scale_factor)
        if kw > MAX_CHANNEL_VALUE:
            raise INA219ValidationError(
                f"Scaled lab power {kw:.3f} kW exceeds UrjaLens channel max ({MAX_CHANNEL_VALUE} kW)"
            )
        return kw


def _finite_float(obj: dict[str, Any], key: str) -> float:
    val = obj.get(key)
    if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
        raise INA219ValidationError(f"Field {key!r} must be a finite number, got {val!r}")
    return float(val)


def parse_ina219_line(line: str, max_bus_v: float = INA219_MAX_BUS_V) -> INA219Frame:
    """Parse and safety-validate one NDJSON line emitted by ``esp32_ina219_readonly.ino``."""
    stripped = (line or "").strip()
    if not stripped:
        raise INA219ValidationError("Empty INA219 frame")
    try:
        raw = json.loads(stripped)
    except json.JSONDecodeError as exc:
        raise INA219ValidationError(f"Malformed JSON frame: {exc}") from exc
    if not isinstance(raw, dict):
        raise INA219ValidationError("INA219 frame must be a JSON object")

    schema = raw.get("schema")
    if schema != INA219_SCHEMA:
        raise INA219ValidationError(f"Expected schema {INA219_SCHEMA!r}, got {schema!r}")

    device_id = raw.get("device_id")
    if not isinstance(device_id, str) or not device_id.strip():
        raise INA219ValidationError("device_id must be a non-empty string")

    seq = raw.get("seq")
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
        raise INA219ValidationError(f"seq must be a non-negative int, got {seq!r}")

    overflow = raw.get("overflow", False)
    if not isinstance(overflow, bool):
        raise INA219ValidationError("overflow must be a boolean")
    if overflow:
        raise INA219ValidationError("INA219 reported math/shunt overflow; discarding sample")

    bus_v = _finite_float(raw, "bus_v")
    shunt_mv = _finite_float(raw, "shunt_mv")
    current_ma = _finite_float(raw, "current_ma")
    power_mw = _finite_float(raw, "power_mw")

    if bus_v < 0.0 or bus_v > max_bus_v:
        raise INA219ValidationError(
            f"bus_v={bus_v} V outside safe INA219 DC range [0, {max_bus_v}] V"
        )
    if current_ma < 0.0 or current_ma > INA219_MAX_CURRENT_MA:
        raise INA219ValidationError(
            f"current_ma={current_ma} mA outside safe bench range [0, {INA219_MAX_CURRENT_MA}] mA"
        )
    if power_mw < 0.0:
        raise INA219ValidationError(f"power_mw must be non-negative, got {power_mw}")

    # Cross-check reported INA219 power register against V * I (allow 15% + 10 mW tolerance
    # for INA219 internal power-LSB quantization at very low loads).
    expected_mw = bus_v * current_ma
    tolerance_mw = max(10.0, expected_mw * 0.15)
    if abs(power_mw - expected_mw) > tolerance_mw:
        raise INA219ValidationError(
            f"INA219 power_mw ({power_mw:.2f}) disagrees with bus_v*current_ma ({expected_mw:.2f})"
        )

    parsed_ts: datetime | None = None
    if raw.get("ts") is not None:
        ts_val = raw["ts"]
        if not isinstance(ts_val, str):
            raise INA219ValidationError("ts must be an ISO-8601 string when present")
        try:
            dt = datetime.fromisoformat(ts_val)
        except ValueError as exc:
            raise INA219ValidationError(f"Invalid ISO ts: {ts_val!r}") from exc
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise INA219ValidationError("ts must be timezone-aware when present")
        parsed_ts = dt

    return INA219Frame(
        device_id=device_id.strip(),
        seq=seq,
        bus_v=bus_v,
        shunt_mv=shunt_mv,
        current_ma=current_ma,
        power_mw=power_mw,
        overflow=overflow,
        ts=parsed_ts,
    )


class INA219Adapter:
    """Bridges validated ESP32/INA219 NDJSON lines into a UrjaLens ``MinuteAggregator``."""

    def __init__(
        self,
        target_channel: str = "office",
        bench_scale_factor: float = 1.0,
        max_bus_v: float = INA219_MAX_BUS_V,
    ) -> None:
        if target_channel not in ALL_CHANNEL_SET:
            raise ValueError(f"Invalid target_channel {target_channel!r}; allowed: {sorted(ALL_CHANNEL_SET)}")
        if target_channel == "incomer_kvar":
            raise ValueError(
                "INA219 measures DC power only and cannot map to AC reactive power 'incomer_kvar'"
            )
        if bench_scale_factor <= 0 or not math.isfinite(bench_scale_factor):
            raise ValueError("bench_scale_factor must be a positive finite number")
        self.target_channel = target_channel
        self.bench_scale_factor = float(bench_scale_factor)
        self.max_bus_v = float(max_bus_v)
        self.frames_ok = 0
        self.frames_rejected = 0
        self.last_error: str | None = None

    def ingest_line(
        self,
        line: str,
        aggregator: MinuteAggregator,
        fallback_ts: datetime | None = None,
    ) -> INA219Frame | None:
        """Parse one NDJSON line and accumulate its kW into ``aggregator``."""
        try:
            frame = parse_ina219_line(line, max_bus_v=self.max_bus_v)
            kw = frame.to_kw(self.bench_scale_factor)
            ts = frame.ts or fallback_ts or datetime.now(timezone.utc).astimezone(IST)
            accepted = aggregator.add_sample(ts, {self.target_channel: kw})
            if not accepted:
                raise INA219ValidationError("Sample rejected by MinuteAggregator range validation")
            self.frames_ok += 1
            return frame
        except INA219ValidationError as exc:
            self.frames_rejected += 1
            self.last_error = str(exc)
            return None

    def ingest_stream(
        self,
        lines: Iterable[str],
        aggregator: MinuteAggregator,
        fallback_ts: datetime | None = None,
    ) -> Iterator[INA219Frame]:
        """Consume an iterable of NDJSON lines (file, stdin, or optional serial port)."""
        for line in lines:
            if not line.strip():
                continue
            frame = self.ingest_line(line, aggregator, fallback_ts=fallback_ts)
            if frame is not None:
                yield frame

    def ingest_file(
        self,
        path: str | Path,
        aggregator: MinuteAggregator,
        fallback_ts: datetime | None = None,
    ) -> list[INA219Frame]:
        """Replay a recorded NDJSON fixture file without requiring physical hardware."""
        with Path(path).open("r", encoding="utf-8") as handle:
            return list(self.ingest_stream(handle, aggregator, fallback_ts=fallback_ts))


def open_optional_serial_lines(device: str, baudrate: int = 115200, timeout_s: float = 2.0) -> TextIO:
    """Open a local USB serial port only when the user explicitly attaches a lab ESP32.

    Requires optional ``pyserial``; core gateway, emulator, tests, and file replay
    require zero third-party packages.
    """
    try:
        import serial  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "pyserial is not installed. Use NDJSON file/stdin replay for hardware-free lab tests, "
            "or install pyserial in a local bench environment to read a USB-attached ESP32."
        ) from exc
    return serial.Serial(port=device, baudrate=int(baudrate), timeout=float(timeout_s))  # type: ignore[return-value]
