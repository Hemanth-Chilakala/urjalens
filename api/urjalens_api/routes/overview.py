from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/overview", response_model=schemas.Overview)
def overview(ctx=Depends(context)):
    return safe(services.overview(*ctx))
