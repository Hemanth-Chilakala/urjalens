from fastapi import APIRouter, Depends, HTTPException
from .common import bounds, context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/heats", response_model=schemas.Heats)
def heats(start: str | None = None, end: str | None = None, ctx=Depends(context)):
    s, now = ctx
    lo, hi = bounds(s, now, start, end)
    return safe(s.cached(("heats_response", now, lo, hi), lambda: services.heats(s, now, lo, hi)))


@router.get("/heats/{heat_id}", response_model=schemas.HeatDetail)
def heat(heat_id: str, ctx=Depends(context)):
    s, now = ctx
    result = s.cached(("heat_detail", now, heat_id), lambda: services.heat_detail(s, now, heat_id))
    if result is None:
        raise HTTPException(404, "Heat not found before the demo clock")
    return safe(result)
