from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/impact", response_model=schemas.Impact)
def impact(ctx=Depends(context)):
    return safe(services.impact(ctx[0]), "modelled")
