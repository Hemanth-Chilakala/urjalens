"""Gateway proof: the read-only edge gateway reads an EMULATED PM2230 and the app stores the values.

Runs on loopback only. The emulated meter answers the PM2230's published total
active and reactive power registers (3060 and 3068, Schneider FA279161, register
list v1001, rows 221 and 225); the other channels use the emulator's own
addresses. The gateway polls, averages each minute and posts to the real FastAPI
/api/ingest (in-process test client, temporary database). The script then reads
the stored rows back from the app and draws one picture.

    python scripts/gateway_proof.py [--out docs/evidence/gateway]
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for extra in (ROOT, ROOT / "api", ROOT / "engine"):
    sys.path.insert(0, str(extra))

import pandas as pd  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from gateway.edge.buffer import DurableBuffer  # noqa: E402
from gateway.edge.constants import IST  # noqa: E402
from gateway.edge.ingest_client import IngestClient  # noqa: E402
from gateway.edge.mapping import parse_mapping  # noqa: E402
from gateway.edge.modbus_client import BackoffPolicy  # noqa: E402
from gateway.edge.modbus_emulator import FoundryLoadProfile, LocalModbusEmulator  # noqa: E402
from gateway.edge.modbus_protocol import decode_registers_to_value  # noqa: E402
from gateway.edge.runner import EdgeGateway  # noqa: E402
from urjalens_api.main import create_app  # noqa: E402
from urjalens_api.settings import Settings  # noqa: E402

CONFIGS = ROOT / "gateway" / "configs"
UNITS = {"incomer_kvar": "kvar"}
LABELS = {"incomer_kw": "Incomer, total active power", "incomer_kvar": "Incomer, total reactive power",
          "furnace": "Furnace", "sand_plant": "Sand plant", "fettling": "Fettling", "dust_collector": "Dust collector",
          "lighting": "Lighting", "office": "Office", "compressor": "Compressor", "cooling": "Cooling pumps"}


def mapping():
    """The emulator map, with the PM2230 published registers for the incomer (as the gateway test does)."""
    local = json.loads((CONFIGS / "generic_emulator_map.json").read_text(encoding="utf8"))
    template = json.loads((CONFIGS / "schneider_pilot_template.json").read_text(encoding="utf8"))
    pm2230 = template["channels"][:2]
    for ch in pm2230:
        ch["sources"][0]["endpoint_id"] = local["endpoints"][0]["id"]
    local["channels"] = pm2230 + local["channels"][2:]
    local["name"] = "Emulated PM2230 (published registers 3060, 3068) and emulated feeders"
    return parse_mapping(local)


def run() -> dict:
    t0 = datetime(2026, 11, 28, 19, 58, 0, tzinfo=IST)
    key = "gateway-proof-key"
    fast = BackoffPolicy(base_s=0.01, max_s=0.05, factor=2.0, jitter_ratio=0.0)
    profile = FoundryLoadProfile()
    the_map = mapping()
    rows = []
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(db_path=str(Path(tmp) / "api.db"), demo_at="2026-11-28T20:05:00+05:30",
                            ingest_api_key=key, public_demo=False, log_level="WARNING")
        with TestClient(create_app(settings)) as app:
            def transport(url, headers, body, timeout_s):
                resp = app.post("/" + url.split("://", 1)[1].split("/", 1)[1], headers=headers, content=body)
                return int(resp.status_code), bytes(resp.content)

            with LocalModbusEmulator(host="127.0.0.1", port=0, mapping=the_map) as emu, \
                    DurableBuffer(Path(tmp) / "gw.sqlite", retry_backoff=fast) as buf:
                live = the_map.override_endpoint_hosts("127.0.0.1", emu.port)
                ingest = IngestClient("http://127.0.0.1:7860", api_key=key, transport=transport)
                with EdgeGateway(live, buf, ingest, modbus_backoff=fast) as gw:
                    emu.update_channels(profile.sample(0, t0))
                    gw.poll_once(now=t0 + timedelta(seconds=15))
                    for ch in live.channels:
                        src = ch.sources[0]
                        words = gw.clients[src.endpoint_id].read_registers(
                            src.unit_id, src.function_code, src.pdu_address, src.word_count)
                        rows.append({"channel": ch.channel, "device": src.device_tag, "unit_id": src.unit_id,
                                     "function_code": src.function_code, "register": src.address,
                                     "address_base": src.address_base, "pdu_address": src.pdu_address,
                                     "data_type": src.data_type, "scale": src.scale,
                                     "raw_words": [f"0x{w:04X}" for w in words],
                                     "value": decode_registers_to_value(words, src.data_type, src.scale, src.offset),
                                     "unit": UNITS.get(ch.channel, "kW")})
                    gw.poll_once(now=t0 + timedelta(seconds=45))
                    emu.update_channels(profile.sample(1, t0 + timedelta(minutes=1)))
                    gw.poll_once(now=t0 + timedelta(minutes=1, seconds=15))
                    gw.flush_and_enqueue(now=t0 + timedelta(minutes=2))
                    outcome = gw.drain_once()
                    reads, writes = emu.reads_served, emu.rejected_write_attempts
            stamp = pd.Timestamp(t0.isoformat())
            stored = app.app.state.demo.store.read_readings(stamp, stamp + pd.Timedelta(minutes=1))
    for r in rows:
        r["stored"] = float(stored[r["channel"]].iloc[0]) if r["channel"] in stored else None
    return {"emulated": True, "minute": t0.isoformat(), "mapping": the_map.name,
            "verified_against_datasheet": the_map.verified_against_datasheet,
            "ingest": {"ok": outcome.ok, "status": outcome.status_code, "accepted": outcome.accepted,
                       "provenance": outcome.provenance},
            "emulator_reads_served": reads, "emulator_writes_rejected": writes, "rows": rows}


def picture(result: dict, path: Path) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    head = ["Meter point (emulated)", "Modbus ID", "Register", "Raw words", "Decoding", "Value", "Stored by the app"]
    body = [[f"{LABELS[r['channel']]}\n{r['device']}", str(r["unit_id"]),
             f"{r['register']}" + (" *" if r["register"] in (3060, 3068) else ""),
             " ".join(r["raw_words"]),
             "FLOAT32 " + (r["unit"] if r["scale"] == 1 else "W, ÷ 1000"),
             f"{r['value']:,.1f} {r['unit']}",
             "not stored" if r["stored"] is None else f"{r['stored']:,.1f} {r['unit']}"] for r in result["rows"]]
    fig = plt.figure(figsize=(16, 9.2), dpi=110, facecolor="white")
    fig.text(0.03, 0.945, "EMULATED METER: the UrjaLens gateway reads registers and the app stores the values",
             fontsize=20, weight="bold", color="#111")
    ing = result["ingest"]
    fig.text(0.03, 0.900, f"Minute {result['minute'][11:16]} IST · read-only Modbus TCP (function 03) · "
             f"posted to /api/ingest: HTTP {ing['status']}, {ing['accepted']} minutes accepted · "
             "the gateway sends no writes", fontsize=13.5, color="#333")
    ax = fig.add_axes([0.03, 0.13, 0.94, 0.74])
    ax.axis("off")
    table = ax.table(cellText=body, colLabels=head, loc="upper left", cellLoc="left",
                     colWidths=[0.24, 0.08, 0.08, 0.15, 0.15, 0.13, 0.15])
    table.auto_set_font_size(False)
    table.set_fontsize(13)
    table.scale(1, 2.9)
    for (row, _), cell in table.get_celld().items():
        cell.set_edgecolor("#bbb")
        if row == 0:
            cell.set_facecolor("#e8eef5")
            cell.set_text_props(weight="bold")
    for y, text, colour, weight in (
            (0.105, "* PM2230 published registers: 3060 total active power, 3068 total reactive power, FLOAT32", "#333", "normal"),
            (0.075, "   (Schneider FA279161, register list v1001, rows 221 and 225). Other rows use emulator addresses.", "#333", "normal"),
            (0.035, "A software emulator on one computer, not a real Schneider meter. Confirm word order and address base on site.",
             "#9a1b1b", "bold")):
        fig.text(0.03, y, text, fontsize=13.5, color=colour, weight=weight)
    fig.savefig(path, facecolor="white")
    plt.close(fig)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="docs/evidence/gateway")
    out = Path(ap.parse_args().out)
    out.mkdir(parents=True, exist_ok=True)
    result = run()
    if not (result["ingest"]["ok"] and result["ingest"]["accepted"] == 2):
        raise SystemExit(f"ingest failed: {result['ingest']}")
    (out / "gateway_proof.json").write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n", encoding="utf8")
    picture(result, out / "gateway_emulated_pm2230.png")
    for r in result["rows"]:
        print(f"{r['channel']:15} unit {r['unit_id']} reg {r['register']:5} {' '.join(r['raw_words'])} "
              f"-> {r['value']:8.1f} {r['unit']:4} stored {r['stored']}")
    print(result["ingest"])


if __name__ == "__main__":
    main()
