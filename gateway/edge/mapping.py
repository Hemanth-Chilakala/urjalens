"""Configurable read-only Modbus register mapping loader and validator.

Supports both multi-unit Panel Server style deployments (e.g. EcoStruxure PAS600
exposing multiple downstream Modbus unit IDs over one TCP endpoint) and single-
meter endpoints, plus multi-source channel summation (such as 12-pulse furnace
M9 + M9b -> ``furnace``).

Mappings carry explicit provenance metadata (``mapping_status`` and
``verified_against_datasheet``) so generic emulator maps are never mistaken for
verified vendor register tables.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any

from .constants import ALL_CHANNEL_SET, MAX_GATEWAY_ID_LEN, resolve_timezone
from .modbus_protocol import (
    SUPPORTED_DATA_TYPES,
    assert_read_only_fc,
    register_word_count,
)

VALID_MAPPING_STATUSES = frozenset(
    (
        "generic_emulator_unverified",
        "vendor_verified_from_official_source",
        "template_requires_datasheet_verification",
    )
)
VALID_COMBINE_MODES = frozenset(("single", "sum"))
VALID_NEGATIVE_POLICIES = frozenset(("reject", "clamp_zero"))


class MappingConfigError(ValueError):
    """Raised when a gateway register mapping file is invalid or incomplete."""


@dataclass(frozen=True)
class EndpointConfig:
    id: str
    host: str
    port: int
    timeout_s: float = 3.0
    description: str = ""


@dataclass(frozen=True)
class RegisterSource:
    endpoint_id: str
    unit_id: int
    function_code: int
    address: int          # Original configured address
    pdu_address: int      # 0-based PDU address sent over Modbus TCP
    address_base: int     # 0 or 1
    data_type: str
    word_count: int
    scale: float = 1.0
    offset: float = 0.0
    device_tag: str = ""
    note: str = ""


@dataclass(frozen=True)
class ChannelMapping:
    channel: str
    combine: str
    on_negative: str
    sources: tuple[RegisterSource, ...]


@dataclass(frozen=True)
class GatewayMapping:
    name: str
    gateway_id: str
    timezone: str
    mapping_status: str
    verified_against_datasheet: bool
    source_reference: str
    poll_interval_s: float
    ingest_batch_size: int
    endpoints: dict[str, EndpointConfig]
    channels: tuple[ChannelMapping, ...]

    def override_endpoint_hosts(self, host: str, port: int) -> GatewayMapping:
        """Return a copy with all endpoints pointed at a local emulator host/port."""
        updated = {
            eid: EndpointConfig(
                id=ep.id,
                host=host,
                port=port,
                timeout_s=ep.timeout_s,
                description=ep.description,
            )
            for eid, ep in self.endpoints.items()
        }
        return GatewayMapping(
            name=self.name,
            gateway_id=self.gateway_id,
            timezone=self.timezone,
            mapping_status=self.mapping_status,
            verified_against_datasheet=self.verified_against_datasheet,
            source_reference=self.source_reference,
            poll_interval_s=self.poll_interval_s,
            ingest_batch_size=self.ingest_batch_size,
            endpoints=updated,
            channels=self.channels,
        )


def _require_str(obj: dict[str, Any], key: str, ctx: str) -> str:
    val = obj.get(key)
    if not isinstance(val, str) or not val.strip():
        raise MappingConfigError(f"{ctx}.{key} must be a non-empty string")
    return val.strip()


def _parse_int(value: Any, name: str, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise MappingConfigError(
            f"{name} must be an integer in [{lo}, {hi}], got {value!r}"
        )
    if not (lo <= value <= hi):
        raise MappingConfigError(f"{name} out of range [{lo}, {hi}]: {value}")
    return value


def _parse_float(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise MappingConfigError(f"{name} must be a finite number, got {value!r}")
    fval = float(value)
    if fval != fval or fval in (float("inf"), float("-inf")):
        raise MappingConfigError(f"{name} must be finite")
    return fval


def parse_mapping(data: dict[str, Any]) -> GatewayMapping:
    """Validate and construct a ``GatewayMapping`` from parsed JSON."""
    if not isinstance(data, dict):
        raise MappingConfigError("Mapping root must be a JSON object")

    name = _require_str(data, "name", "root")
    gateway_id = _require_str(data, "gateway_id", "root")
    if len(gateway_id) > MAX_GATEWAY_ID_LEN:
        raise MappingConfigError(f"gateway_id exceeds {MAX_GATEWAY_ID_LEN} characters")

    tz_name = str(data.get("timezone", "Asia/Kolkata")).strip()
    resolve_timezone(tz_name)

    mapping_status = _require_str(data, "mapping_status", "root")
    if mapping_status not in VALID_MAPPING_STATUSES:
        raise MappingConfigError(
            f"Unsupported mapping_status {mapping_status!r}; expected one of {sorted(VALID_MAPPING_STATUSES)}"
        )
    if mapping_status == "template_requires_datasheet_verification":
        raise MappingConfigError(
            "Mapping is an unpopulated commissioning template "
            "(mapping_status='template_requires_datasheet_verification'). "
            "Populate verified register addresses from the official meter/Panel Server "
            "Modbus register list and update mapping_status before running."
        )

    verified = data.get("verified_against_datasheet")
    if not isinstance(verified, bool):
        raise MappingConfigError("root.verified_against_datasheet must be a boolean")
    source_ref = _require_str(data, "source_reference", "root")
    if verified and mapping_status != "vendor_verified_from_official_source":
        raise MappingConfigError(
            "verified_against_datasheet=true requires mapping_status='vendor_verified_from_official_source'"
        )

    poll_interval_s = _parse_float(data.get("poll_interval_s", 5.0), "root.poll_interval_s")
    if poll_interval_s <= 0:
        raise MappingConfigError("root.poll_interval_s must be positive")
    ingest_batch_size = _parse_int(
        data.get("ingest_batch_size", 60), "root.ingest_batch_size", 1, 2000
    )

    raw_endpoints = data.get("endpoints")
    if not isinstance(raw_endpoints, list) or not raw_endpoints:
        raise MappingConfigError("root.endpoints must be a non-empty list")

    endpoints: dict[str, EndpointConfig] = {}
    for idx, ep in enumerate(raw_endpoints):
        if not isinstance(ep, dict):
            raise MappingConfigError(f"endpoints[{idx}] must be an object")
        eid = _require_str(ep, "id", f"endpoints[{idx}]")
        if eid in endpoints:
            raise MappingConfigError(f"Duplicate endpoint id: {eid!r}")
        host = _require_str(ep, "host", f"endpoints[{idx}]")
        if "*" in host or "/" in host:
            raise MappingConfigError(
                f"endpoints[{idx}].host must be an explicit host/IP (no CIDR/wildcards): {host!r}"
            )
        port = _parse_int(ep.get("port", 502), f"endpoints[{idx}].port", 1, 65535)
        timeout_s = _parse_float(ep.get("timeout_s", 3.0), f"endpoints[{idx}].timeout_s")
        if timeout_s <= 0:
            raise MappingConfigError(f"endpoints[{idx}].timeout_s must be positive")
        endpoints[eid] = EndpointConfig(
            id=eid,
            host=host,
            port=port,
            timeout_s=timeout_s,
            description=str(ep.get("description", "")),
        )

    raw_channels = data.get("channels")
    if not isinstance(raw_channels, list) or not raw_channels:
        raise MappingConfigError("root.channels must be a non-empty list")

    seen_channels: set[str] = set()
    channels: list[ChannelMapping] = []
    for c_idx, ch in enumerate(raw_channels):
        if not isinstance(ch, dict):
            raise MappingConfigError(f"channels[{c_idx}] must be an object")
        ch_name = _require_str(ch, "channel", f"channels[{c_idx}]")
        if ch_name not in ALL_CHANNEL_SET:
            raise MappingConfigError(
                f"channels[{c_idx}].channel {ch_name!r} is not a valid UrjaLens channel; "
                f"allowed: {sorted(ALL_CHANNEL_SET)}"
            )
        if ch_name in seen_channels:
            raise MappingConfigError(f"Duplicate channel mapping: {ch_name!r}")
        seen_channels.add(ch_name)

        combine = str(ch.get("combine", "single")).strip()
        if combine not in VALID_COMBINE_MODES:
            raise MappingConfigError(
                f"channels[{c_idx}].combine must be one of {sorted(VALID_COMBINE_MODES)}"
            )
        on_negative = str(ch.get("on_negative", "reject")).strip()
        if on_negative not in VALID_NEGATIVE_POLICIES:
            raise MappingConfigError(
                f"channels[{c_idx}].on_negative must be one of {sorted(VALID_NEGATIVE_POLICIES)}"
            )

        raw_sources = ch.get("sources")
        if not isinstance(raw_sources, list) or not raw_sources:
            raise MappingConfigError(f"channels[{c_idx}].sources must be a non-empty list")
        if combine == "single" and len(raw_sources) != 1:
            raise MappingConfigError(
                f"channels[{c_idx}] has combine='single' but {len(raw_sources)} sources; use combine='sum'"
            )

        sources: list[RegisterSource] = []
        for s_idx, src in enumerate(raw_sources):
            ctx = f"channels[{c_idx}].sources[{s_idx}]"
            if not isinstance(src, dict):
                raise MappingConfigError(f"{ctx} must be an object")
            ep_id = _require_str(src, "endpoint_id", ctx)
            if ep_id not in endpoints:
                raise MappingConfigError(f"{ctx}.endpoint_id {ep_id!r} is not defined in endpoints")
            unit_id = _parse_int(src.get("unit_id"), f"{ctx}.unit_id", 1, 247)
            fc_raw = _parse_int(src.get("function_code", 3), f"{ctx}.function_code", 1, 127)
            try:
                fc = assert_read_only_fc(fc_raw)
            except Exception as exc:
                raise MappingConfigError(f"{ctx}.function_code rejected: {exc}") from exc

            address_base = _parse_int(src.get("address_base", 0), f"{ctx}.address_base", 0, 1)
            raw_addr = src.get("address")
            if raw_addr is None or isinstance(raw_addr, str):
                raise MappingConfigError(
                    f"{ctx}.address is a placeholder ({raw_addr!r}); "
                    "fill in a verified integer register address from the official register list."
                )
            addr = _parse_int(raw_addr, f"{ctx}.address", address_base, 0xFFFF + address_base)
            pdu_address = addr - address_base
            if not (0 <= pdu_address <= 0xFFFF):
                raise MappingConfigError(f"{ctx}.address produces out-of-range PDU address {pdu_address}")

            data_type = _require_str(src, "data_type", ctx)
            if data_type not in SUPPORTED_DATA_TYPES:
                raise MappingConfigError(
                    f"{ctx}.data_type {data_type!r} unsupported; expected {sorted(SUPPORTED_DATA_TYPES)}"
                )
            word_count = register_word_count(data_type)
            if pdu_address + word_count > 0x10000:
                raise MappingConfigError(f"{ctx} register span exceeds 16-bit address space")

            scale = _parse_float(src.get("scale", 1.0), f"{ctx}.scale")
            offset = _parse_float(src.get("offset", 0.0), f"{ctx}.offset")
            sources.append(
                RegisterSource(
                    endpoint_id=ep_id,
                    unit_id=unit_id,
                    function_code=fc,
                    address=addr,
                    pdu_address=pdu_address,
                    address_base=address_base,
                    data_type=data_type,
                    word_count=word_count,
                    scale=scale,
                    offset=offset,
                    device_tag=str(src.get("device_tag", "")),
                    note=str(src.get("note", "")),
                )
            )

        channels.append(
            ChannelMapping(
                channel=ch_name,
                combine=combine,
                on_negative=on_negative,
                sources=tuple(sources),
            )
        )

    return GatewayMapping(
        name=name,
        gateway_id=gateway_id,
        timezone=tz_name,
        mapping_status=mapping_status,
        verified_against_datasheet=verified,
        source_reference=source_ref,
        poll_interval_s=poll_interval_s,
        ingest_batch_size=ingest_batch_size,
        endpoints=endpoints,
        channels=tuple(channels),
    )


def load_mapping(path: str | Path) -> GatewayMapping:
    """Load and validate a JSON register mapping file."""
    file_path = Path(path)
    try:
        raw = json.loads(file_path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise MappingConfigError(f"Could not read mapping file {file_path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise MappingConfigError(f"Invalid JSON in mapping file {file_path}: {exc}") from exc
    return parse_mapping(raw)
