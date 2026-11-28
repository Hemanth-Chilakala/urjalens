from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from .common import context, safe
from .. import services, schemas
router = APIRouter()


@router.get("/actions", response_model=schemas.Actions)
def actions(status: str = "open,assigned", window: Literal["today", "24h", "7d", "30d"] = "today", ctx=Depends(context)):
    if set(status.split(",")) - {"open", "assigned", "done", "dismissed"}:
        raise HTTPException(422, "Unknown action status")
    return safe(services.actions(*ctx, status, window))


@router.post("/actions/{action_id}", response_model=schemas.Finding)
def update(action_id: str, body: schemas.ActionUpdate, ctx=Depends(context)):
    result = services.set_action(*ctx, action_id, **body.model_dump())
    if result is None:
        raise HTTPException(404, "Action not found in the last 30 days")
    return safe(result)
