from fastapi import APIRouter, Depends
from .common import context, safe, session
from .. import services, schemas
router = APIRouter()


@router.get("/overview", response_model=schemas.Overview)
def overview(ctx=Depends(context), sid: str = Depends(session)):
    s, now = ctx
    s.hydrate_overview(now)
    return safe(services.overview(s, now, session=sid))
