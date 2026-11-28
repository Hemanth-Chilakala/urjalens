from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/impact", response_model=schemas.Impact)
def impact(ctx=Depends(context)):
    s, now = ctx
    return safe(s.cached(("impact", now), lambda: services.impact(s, now)), "modelled")
