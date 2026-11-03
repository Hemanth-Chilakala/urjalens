from fastapi import APIRouter, Depends, HTTPException
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/schedule/tomorrow", response_model=schemas.Schedule)
def tomorrow(ctx=Depends(context)):
    return safe(services.schedule(*ctx), "modelled")


@router.post("/schedule/optimise", response_model=schemas.Schedule)
def optimise(body: schemas.ScheduleRequest, ctx=Depends(context)):
    try:
        result = services.schedule(*ctx, body.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return safe(result, "modelled")
