from fastapi import APIRouter, Depends
from .common import context, session
router = APIRouter()


@router.post("/demo/reset")
def reset(ctx=Depends(context), sid: str = Depends(session)):
    # Only this browser's session: its action states, bot memory and messages.
    ctx[0].store.reset_session(sid)
    return {"status": "ok", "session": sid}
