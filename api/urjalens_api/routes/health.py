from fastapi import APIRouter, Depends
from .common import context, safe
from ..schemas import Health
router = APIRouter()


@router.get("/health", response_model=Health)
def health(ctx=Depends(context)):
    s, now = ctx
    return safe(dict(status="ok", version="0.2.0", data_start=s.dataset.readings.index[0].isoformat(), data_end=min(now, s.dataset.readings.index[-1]).isoformat(), now=now.isoformat(), readings_rows=int((s.dataset.readings.index < now).sum()), dataset="twin-v1"))
