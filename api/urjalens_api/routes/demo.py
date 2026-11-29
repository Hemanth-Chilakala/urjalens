from fastapi import APIRouter, Depends, Request
from .common import SESSION_HEADER, context, issue_session, require_session
router = APIRouter()


@router.post("/demo/session")
def new_session(request: Request):
    # Stateless: the token is an HMAC over a random id, so issuing writes nothing.
    sid, token = issue_session(request.app.state.settings)
    s = request.app.state.demo
    return {"token": token, "session_id": sid, "header": SESSION_HEADER, "clock": s.clock(), "data_revision": s.revision,
            "heat_log_mode": "commit" if s.settings.heat_log_commits else "preview"}


@router.post("/demo/reset")
def reset(ctx=Depends(context), sid: str = Depends(require_session)):
    # Only the caller's session: action states, bot memory, heat-log previews,
    # messages, its plans and its plan approvals.
    ctx[0].store.reset_session(sid)
    return {"status": "ok", "session": sid}
