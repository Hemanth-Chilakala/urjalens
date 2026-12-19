"""End-to-end UrjaLens 2.0 read-only EdgeGateway orchestrator."""

from __future__ import annotations

from datetime import datetime, timezone
import threading
import time
from typing import Any

from .aggregator import MinuteAggregator
from .buffer import DurableBuffer, EnqueueResult
from .constants import resolve_timezone
from .health import GatewayHealth, LocalHealthServer
from .ingest_client import DeliveryOutcome, IngestClient
from .mapping import GatewayMapping
from .modbus_client import BackoffPolicy, ModbusConnectionError, ReadOnlyModbusClient
from .modbus_protocol import ModbusProtocolError


class EdgeGateway:
    """Orchestrates read-only Modbus polling, minute aggregation, SQLite buffering, and ingest."""

    def __init__(
        self,
        mapping: GatewayMapping,
        buffer: DurableBuffer,
        ingest_client: IngestClient,
        modbus_backoff: BackoffPolicy | None = None,
        health_host: str = "127.0.0.1",
        health_port: int | None = None,
    ) -> None:
        self.mapping = mapping
        self.tz = resolve_timezone(mapping.timezone)
        self.buffer = buffer
        self.ingest_client = ingest_client

        neg_policies = {ch.channel: ch.on_negative for ch in mapping.channels}
        self.aggregator = MinuteAggregator(tz=self.tz, negative_policies=neg_policies)

        self.clients: dict[str, ReadOnlyModbusClient] = {
            eid: ReadOnlyModbusClient(ep, backoff=modbus_backoff or BackoffPolicy())
            for eid, ep in mapping.endpoints.items()
        }

        self.health = GatewayHealth(
            gateway_id=mapping.gateway_id,
            ingest_endpoint=ingest_client.endpoint,
            mapping_name=mapping.name,
            mapping_status=mapping.mapping_status,
            verified_against_datasheet=mapping.verified_against_datasheet,
            buffer_stats_provider=self.buffer.stats,
            validation_stats_provider=self.aggregator.stats,
        )
        for ep in mapping.endpoints.values():
            self.health.register_meter(ep.id, ep.host, ep.port)

        self.health_server: LocalHealthServer | None = (
            LocalHealthServer(self.health, host=health_host, port=health_port)
            if health_port is not None
            else None
        )
        self._stop_event = threading.Event()

    def poll_once(self, now: datetime | None = None) -> dict[str, float]:
        """Poll all configured read-only Modbus channels once and accumulate into the aggregator."""
        ts = (now or datetime.now(timezone.utc)).astimezone(self.tz)
        sample: dict[str, float] = {}
        ep_ok: dict[str, bool] = {}
        ep_err: dict[str, str | None] = {}

        for ch_map in self.mapping.channels:
            values: list[float] = []
            channel_ok = True
            for src in ch_map.sources:
                client = self.clients[src.endpoint_id]
                try:
                    val = client.read_source(src)
                    values.append(val)
                    ep_ok.setdefault(src.endpoint_id, True)
                except (ModbusConnectionError, ModbusProtocolError, ValueError, OSError) as exc:
                    ep_ok[src.endpoint_id] = False
                    ep_err[src.endpoint_id] = str(exc)
                    channel_ok = False
                    break
            if channel_ok and values:
                sample[ch_map.channel] = sum(values) if ch_map.combine == "sum" else values[0]

        for eid, client in self.clients.items():
            if eid in ep_ok:
                self.health.record_meter_poll(
                    endpoint_id=eid,
                    ok=ep_ok[eid],
                    connected=client.connected,
                    reconnects=client.reconnects,
                    error=ep_err.get(eid),
                )

        if sample:
            return self.aggregator.add_sample(ts, sample)
        return {}

    def flush_and_enqueue(
        self,
        now: datetime | None = None,
        include_current: bool = False,
    ) -> list[EnqueueResult]:
        """Flush closed minute buckets (never future) into the durable SQLite buffer."""
        ts = (now or datetime.now(timezone.utc)).astimezone(self.tz)
        rows = self.aggregator.flush_up_to(ts, include_current=include_current)
        results: list[EnqueueResult] = []
        for row in rows:
            results.append(self.buffer.enqueue(self.mapping.gateway_id, row))
        return results

    def drain_once(self, now_epoch: float | None = None) -> DeliveryOutcome:
        """Deliver one due batch from the durable buffer to UrjaLens /api/ingest."""
        outcome = self.ingest_client.drain_buffer(
            buffer=self.buffer,
            gateway_id=self.mapping.gateway_id,
            batch_size=self.mapping.ingest_batch_size,
            now_epoch=now_epoch,
        )
        self.health.record_ingest_outcome(
            kind=outcome.kind,
            status_code=outcome.status_code,
            accepted=outcome.accepted,
            error=outcome.error,
        )
        return outcome

    def drain_all_due(self, max_batches: int = 50, now_epoch: float | None = None) -> list[DeliveryOutcome]:
        """Drain due buffered batches until empty, failure, or ``max_batches``."""
        outcomes: list[DeliveryOutcome] = []
        for _ in range(max_batches):
            out = self.drain_once(now_epoch=now_epoch)
            if out.kind == "empty":
                break
            outcomes.append(out)
            if not out.ok and out.kind in ("transient", "auth_error"):
                break
        return outcomes

    def run_cycle(
        self,
        now: datetime | None = None,
        include_current: bool = False,
        now_epoch: float | None = None,
    ) -> dict[str, Any]:
        """Execute one poll -> flush -> drain cycle (useful for loops and tests)."""
        polled = self.poll_once(now=now)
        enqueued = self.flush_and_enqueue(now=now, include_current=include_current)
        delivery = self.drain_once(now_epoch=now_epoch)
        return {
            "polled_channels": len(polled),
            "enqueued": [r.action for r in enqueued],
            "delivery": delivery,
        }

    def start_health_server(self) -> int | None:
        if self.health_server is not None:
            return self.health_server.start()
        return None

    def run_forever(self, max_cycles: int | None = None) -> int:
        """Run continuous read-only polling + store-and-forward loop until stopped."""
        self._stop_event.clear()
        self.start_health_server()
        cycles = 0
        try:
            while not self._stop_event.is_set():
                self.run_cycle()
                cycles += 1
                if max_cycles is not None and cycles >= max_cycles:
                    break
                self._stop_event.wait(self.mapping.poll_interval_s)
        except KeyboardInterrupt:
            pass
        finally:
            self.close()
        return cycles

    def stop(self) -> None:
        self._stop_event.set()

    def close(self) -> None:
        self._stop_event.set()
        if self.health_server is not None:
            self.health_server.stop()
        for client in self.clients.values():
            client.close()

    def __enter__(self) -> EdgeGateway:
        self.start_health_server()
        return self

    def __exit__(self, *exc) -> None:
        self.close()
