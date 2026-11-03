# Gateway simulator

From the repository root (Git Bash):

```sh
export INGEST_API_KEY=your-local-key
.venv/Scripts/python gateway/simulate_gateway.py --url http://localhost:7860 --speed 60
```

`--speed` is seconds between samples; `--from '2026-11-02T06:00:00+05:30'`
starts historical catch-up. Future minutes are never posted. Failed deliveries
retry the same minute. Each minute is a wide ten-channel payload; repeated
delivery overwrites that minute idempotently. The server must use the same key.
The simulator rebuilds its deterministic twin at IST midnight.

Hardware gateways can send the same JSON with `gateway_id`, `readings` and an
`X-Api-Key` header. The API accepts 1–2,000 minute-aligned rows, validates every
channel and rejects future rows. Partial channel rows preserve other channels.
Ingest is disabled when the server has no `INGEST_API_KEY`.
