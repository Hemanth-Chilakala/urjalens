"""Shared constants aligned with UrjaLens ingest API and read-only Modbus policy."""

from __future__ import annotations

from datetime import timedelta, timezone, tzinfo

try:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore[assignment]
    ZoneInfoNotFoundError = Exception  # type: ignore[assignment,misc]

# Matches engine/urjalens/config.py ALL_COLUMNS exactly.
CHANNELS: tuple[str, ...] = (
    "furnace",
    "sand_plant",
    "fettling",
    "dust_collector",
    "compressor",
    "cooling",
    "lighting",
    "office",
)
INCOMER_KW = "incomer_kw"
INCOMER_KVAR = "incomer_kvar"
ALL_CHANNELS: tuple[str, ...] = CHANNELS + (INCOMER_KW, INCOMER_KVAR)
ALL_CHANNEL_SET: frozenset[str] = frozenset(ALL_CHANNELS)

# Matches api/urjalens_api/schemas.py Reading & IngestRequest validation.
MIN_CHANNEL_VALUE = 0.0
MAX_CHANNEL_VALUE = 5000.0
MAX_INGEST_BATCH_ROWS = 2000
MAX_GATEWAY_ID_LEN = 120

# Strict read-only Modbus TCP function-code whitelist.
FC_READ_HOLDING_REGISTERS = 0x03
FC_READ_INPUT_REGISTERS = 0x04
ALLOWED_READ_FUNCTION_CODES: frozenset[int] = frozenset(
    (FC_READ_HOLDING_REGISTERS, FC_READ_INPUT_REGISTERS)
)

# Common Modbus write/control function codes (always rejected).
KNOWN_WRITE_FUNCTION_CODES: frozenset[int] = frozenset(
    (0x05, 0x06, 0x0F, 0x10, 0x16, 0x17)
)

# Standard Modbus exception codes.
EX_ILLEGAL_FUNCTION = 0x01
EX_ILLEGAL_DATA_ADDRESS = 0x02
EX_ILLEGAL_DATA_VALUE = 0x03
EX_SLAVE_DEVICE_FAILURE = 0x04
EX_GATEWAY_TARGET_FAILED = 0x0B

# Modbus protocol limit for FC03/FC04 quantity per request.
MAX_MODBUS_REGISTER_COUNT = 125

LOOPBACK_HOSTS: frozenset[str] = frozenset(("127.0.0.1", "localhost", "::1"))

IST = timezone(timedelta(hours=5, minutes=30), name="IST")


def resolve_timezone(tz_name: str) -> tzinfo:
    """Resolve an IANA timezone name with a stdlib fallback for IST/UTC."""
    cleaned = (tz_name or "Asia/Kolkata").strip()
    if cleaned.upper() in ("UTC", "Z"):
        return timezone.utc
    if cleaned in ("Asia/Kolkata", "IST", "+05:30"):
        if ZoneInfo is not None:
            try:
                return ZoneInfo("Asia/Kolkata")
            except ZoneInfoNotFoundError:
                return IST
        return IST
    if ZoneInfo is not None:
        try:
            return ZoneInfo(cleaned)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Unknown or unavailable timezone: {cleaned!r}") from exc
    raise ValueError(f"Timezone {cleaned!r} requires zoneinfo support")


def ensure_loopback_host(host: str, purpose: str = "service") -> str:
    """Enforce loopback-only binding for local emulators and local health servers."""
    normalized = (host or "").strip().lower()
    if normalized not in LOOPBACK_HOSTS:
        raise ValueError(
            f"{purpose} must bind to a loopback host ({sorted(LOOPBACK_HOSTS)}), got {host!r}"
        )
    return "127.0.0.1" if normalized == "localhost" else normalized
