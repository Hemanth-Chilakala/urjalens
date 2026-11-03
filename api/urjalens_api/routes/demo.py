from fastapi import APIRouter, Depends
from .common import context
router = APIRouter()


@router.post("/demo/reset")
def reset(ctx=Depends(context)):
    ctx[0].store.reset_demo()
    return {"status": "ok"}
