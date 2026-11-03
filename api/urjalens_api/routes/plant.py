from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/plant", response_model=schemas.Plant)
def plant(ctx=Depends(context)):
    return safe(services.plant(ctx[0]), "assumption")
