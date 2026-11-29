import hmac
import pandas as pd
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from .common import context, public_disabled, safe
from .. import schemas
router = APIRouter()


def authorize(request: Request, x_api_key: str | None = Header(default=None)):
    # The public demo never accepts readings, whatever key is configured.
    public_disabled(request, "Ingest")
    expected = request.app.state.settings.ingest_api_key
    if not expected:
        raise HTTPException(403, "Ingest is disabled; configure INGEST_API_KEY")
    if not x_api_key or not hmac.compare_digest(x_api_key.encode(), expected.encode()):
        raise HTTPException(401, "Invalid ingest key")


@router.post("/ingest", response_model=schemas.IngestResponse, dependencies=[Depends(authorize)])
def ingest(body: schemas.IngestRequest, request: Request, ctx=Depends(context)):
    s, now = ctx
    rows = [r.root for r in body.readings]
    if any(pd.Timestamp(r["ts"]) > now or pd.Timestamp(r["ts"]) < s.dataset.readings.index[0] for r in rows):
        raise HTTPException(422, "Readings must lie in the visible demo range")
    # Merge partial channel payloads: Store replaces whole rows, so preserve the
    # other channels explicitly. Duplicate minutes within a batch are idempotent.
    merged = {}
    for row in rows:
        ts = pd.Timestamp(row["ts"]).tz_convert(s.dataset.readings.index.tz)
        if ts not in merged:
            merged[ts] = s.dataset.readings.loc[ts].to_dict()
        merged[ts].update({k: v for k, v in row.items() if k != "ts"})
    payload = [{"ts": ts.isoformat(), **v} for ts, v in merged.items()]
    s.store.append_readings(payload)
    updated = s.dataset.readings.copy()
    for ts, values in merged.items():
        updated.loc[ts, list(values)] = list(values.values())
    s.dataset.readings = updated
    s.refresh()
    s.store.set_meta("ingest_key", s.key)
    # Demo ingest replays twin rows from the simulator, so it is not "measured"
    # unless a pilot deployment sets INGEST_PROVENANCE=measured.
    provenance = request.app.state.settings.ingest_provenance
    provenance = provenance if provenance in ("simulated", "measured") else "simulated"
    return safe(dict(accepted=len(rows), rejected=0, latest_ts=max(merged).isoformat(), gateway_id=body.gateway_id,
                     provenance=provenance), provenance)
