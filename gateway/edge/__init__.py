"""UrjaLens 2.0 read-only edge gateway and lab integration modules."""

from .aggregator import MinuteAggregator, ValidationStats
from .buffer import DurableBuffer, EnqueueResult
from .constants import (
    ALL_CHANNELS,
    ALLOWED_READ_FUNCTION_CODES,
    CHANNELS,
    INCOMER_KVAR,
    INCOMER_KW,
    IST,
    MAX_CHANNEL_VALUE,
    MAX_INGEST_BATCH_ROWS,
    MIN_CHANNEL_VALUE,
)
from .esp32_ina219 import INA219Adapter, INA219Frame, INA219ValidationError
from .health import GatewayHealth, LocalHealthServer
from .ingest_client import DeliveryOutcome, IngestClient
from .mapping import ChannelMapping, EndpointConfig, GatewayMapping, RegisterSource, load_mapping
from .modbus_client import BackoffPolicy, ReadOnlyModbusClient
from .modbus_emulator import FoundryLoadProfile, LocalModbusEmulator
from .modbus_protocol import ModbusExceptionError, ModbusProtocolError, ReadOnlyViolationError
from .runner import EdgeGateway

__all__ = [
    "ALL_CHANNELS",
    "ALLOWED_READ_FUNCTION_CODES",
    "BackoffPolicy",
    "CHANNELS",
    "ChannelMapping",
    "DeliveryOutcome",
    "DurableBuffer",
    "EdgeGateway",
    "EndpointConfig",
    "EnqueueResult",
    "FoundryLoadProfile",
    "GatewayHealth",
    "GatewayMapping",
    "INA219Adapter",
    "INA219Frame",
    "INA219ValidationError",
    "INCOMER_KVAR",
    "INCOMER_KW",
    "IST",
    "IngestClient",
    "LocalHealthServer",
    "LocalModbusEmulator",
    "MAX_CHANNEL_VALUE",
    "MAX_INGEST_BATCH_ROWS",
    "MIN_CHANNEL_VALUE",
    "MinuteAggregator",
    "ModbusExceptionError",
    "ModbusProtocolError",
    "ReadOnlyModbusClient",
    "ReadOnlyViolationError",
    "RegisterSource",
    "ValidationStats",
    "load_mapping",
]
