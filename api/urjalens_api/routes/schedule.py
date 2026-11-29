from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from .common import context, require_session, safe, scope_of, session
from .. import services, schemas
router = APIRouter()


@router.get("/schedule/sensitivity")
def sensitivity(request: Request):
    """Rs/day sensitivity of the default next-day plan (cycle 70/75/80, heats 10-13
    with fixed and matched mould supply, opening stock 1-4, proposed bands).

    Computed once per snapshot (about 17 s) and cached in memory and in the store;
    it never holds the request lock, so other requests are served meanwhile.
    """
    return safe(services.schedule_sensitivity(request.app.state.demo), "modelled")


@router.get("/schedule/tomorrow", response_model=schemas.Schedule)
def tomorrow(ctx=Depends(context), sid: str = Depends(session)):
    return safe(services.schedule(*ctx, session=scope_of(sid)), "modelled")


@router.post("/schedule/optimise", response_model=schemas.Schedule)
def optimise(body: schemas.ScheduleRequest, ctx=Depends(context), sid: str = Depends(require_session)):
    # A solver run needs a session token, so anonymous clients cannot queue solves
    # on the public host. The custom plan is stored in that session's scope (only
    # it, and its bot, can open or approve it).
    try:
        result = services.schedule(*ctx, body.model_dump(exclude_none=True), session=scope_of(sid))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return safe(result, "modelled")


@router.get("/schedule/approval")
def approval(plan_id: str = Query(pattern=r"^[0-9a-f]{16}$"), ctx=Depends(context), sid: str = Depends(session)):
    """Read-only approval state of one exact plan in this session's scope, so the
    Scheduler can show an approval made on the supervisor's phone."""
    return safe(services.approval_state(*ctx, plan_id, sid), "modelled")


@router.post("/schedule/approve")
def approve(body: schemas.PlanApproval, ctx=Depends(context), sid: str = Depends(require_session)):
    """Approve one exact plan for this session. Idempotent. 404 unknown plan;
    409 stale, superseded or expired, with ``reason``."""
    s, now = ctx
    result = safe(services.approve_plan(s, now, body.plan_id, sid, body.approved_by), "modelled")
    if result.get("approved"):
        return result
    return JSONResponse({"detail": result["message"], **result}, status_code=404 if result["reason"] == "unknown" else 409)
