from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from urjalens.config import ALL_COLUMNS
from .common import bounds, context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/timeseries", response_model=schemas.Timeseries)
def timeseries(channels: str = "incomer_kw,furnace", start: str | None = None, end: str | None = None, res: Literal["1min", "15min", "1h", "1d"] = "15min", ctx=Depends(context)):
    selected = channels.split(",")
    if not selected or len(selected) != len(set(selected)) or set(selected) - set(ALL_COLUMNS):
        raise HTTPException(422, "Unknown or duplicate channels")
    s, now = ctx
    lo, hi = bounds(s, now, start, end)
    return safe(s.cached(("timeseries_response", now, tuple(selected), lo, hi, res), lambda: services.timeseries(s, now, selected, lo, hi, res)))
