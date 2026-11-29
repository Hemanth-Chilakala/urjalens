from fastapi import APIRouter, Depends
from .common import context, safe
from ..schemas import Health
from ..settings import APP_VERSION
router = APIRouter()


@router.get("/health", response_model=Health)
def health(ctx=Depends(context)):
    s, now = ctx
    return safe(dict(status="ok", version=APP_VERSION, data_start=s.dataset.readings.index[0].isoformat(), data_end=min(now, s.dataset.readings.index[-1]).isoformat(),
                     now=now.isoformat(), readings_rows=int((s.dataset.readings.index < now).sum()), dataset="twin-v1",
                     clock=s.clock(), data_revision=s.revision, public_demo=bool(s.settings.public_demo),
                     heat_log_mode="commit" if s.settings.heat_log_commits else "preview", warm_start=bool(s.warm),
                     startup_ms=round(s.startup_ms, 1)))
