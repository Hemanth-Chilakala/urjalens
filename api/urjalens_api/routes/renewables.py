from fastapi import APIRouter, Depends, HTTPException
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/renewables", response_model=schemas.Renewables)
def renewables(ctx=Depends(context)):
    return safe(services.renewables_response(*ctx), "modelled")


@router.post("/renewables/plan", response_model=schemas.Renewables)
def plan(body: schemas.RenewablesRequest, ctx=Depends(context)):
    if body.kwp is not None and body.kwp > ctx[0].cfg.solar.roof_area_m2 / ctx[0].cfg.solar.m2_per_kwp:
        raise HTTPException(422, "kwp exceeds roof limit")
    return safe(services.renewables_response(*ctx, **body.model_dump()), "modelled")
