# Gateway proof: an emulated meter, read and stored

![Emulated meter: register, raw words, value and the value the app stored](gateway_emulated_pm2230.png)

**Emulated meter.** A software emulator on one computer answers Modbus TCP like a meter. No real Schneider device was used. Run on the project VM on 28 Dec 2026.

What happened, once:

1. The emulator served the PM2230's published registers for the incomer and its own addresses for the other nine channels.
2. The UrjaLens edge gateway (`gateway/edge/`) read them with function 03 only. It cannot send a write.
3. It averaged each minute, buffered the rows on disk and posted two minutes to the app's `/api/ingest`.
4. The app answered HTTP 200, accepted both minutes, and stored them as simulated data. The script read the stored rows back: every value matches what the gateway read.

Full output: [gateway_proof.json](gateway_proof.json). To repeat: `python scripts/gateway_proof.py` from the repository root with the project environment (it starts the real API in-process on a temporary database).

## Register list used in this run

| Channel | Meter point | Modbus ID | Register | Type | Unit read | Source of the address |
|---|---|---:|---:|---|---|---|
| `incomer_kw` | M1, PM2230 at the incomer | 1 | 3060 (register number, base 1) | FLOAT32, two words | kW | Schneider [FAQ FA279161](https://www.se.com/es/es/faqs/FA279161/), PM2xxx register list v1001, row 221 |
| `incomer_kvar` | M1, PM2230 at the incomer | 1 | 3068 (base 1) | FLOAT32 | kvar | same, row 225 |
| `furnace` | M9, furnace input | 9 | 200 (base 0) | FLOAT32 | W, divided by 1,000 | emulator address |
| `sand_plant` | M2 | 2 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `fettling` | M3 | 3 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `dust_collector` | M4 | 4 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `lighting` | M5 | 5 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `office` | M6 | 6 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `compressor` | M7 | 7 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |
| `cooling` | M8 | 8 | 200 | FLOAT32 | W ÷ 1,000 | emulator address |

The PowerTag addresses on a real site come from the Panel Server's own Modbus table after pairing, so they are left empty in `gateway/configs/schneider_pilot_template.json` until commissioning. Word order and address base must be checked on the installed PM2230. Details and safety limits: [EDGE_LAB.md](../../EDGE_LAB.md).
