from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/mv", response_model=schemas.MV)
def mv(ctx=Depends(context)):
    return safe(services.mv_response(*ctx))
