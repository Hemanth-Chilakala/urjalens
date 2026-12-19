from datetime import date
import json
from typing import List, Literal
import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import Field
from urjalens import dispatch, renewables, scheduler
from .common import context, require_session, safe, scope_of, session
from .. import services, schemas
router = APIRouter()


# ------------------------------------------------ carbon-aware solar experiment
# Optional and separate from the default plan: nothing here changes /schedule/tomorrow
# or /schedule/optimise, and no plan is stored or sent for approval.

class GridWindow(schemas.RequestBody):
    start_hour: float = Field(ge=0, lt=24)
    end_hour: float = Field(gt=0, le=24)
    t_co2_per_mwh: float = Field(ge=0, le=dispatch.MAX_EF_T_PER_MWH)


class RateWindow(schemas.RequestBody):
    start_hour: float = Field(ge=0, lt=24)
    end_hour: float = Field(gt=0, le=24)
    rs_per_unit: float = Field(ge=0, le=dispatch.MAX_RATE_RS_PER_KWH)


class UserTariff(schemas.RequestBody):
    name: str = Field(min_length=1, max_length=80)
    billing_unit: Literal["kWh", "kVAh"] = "kWh"
    windows: List[RateWindow] = Field(min_length=1, max_length=dispatch.MAX_WINDOWS)


class DispatchRequest(schemas.RequestBody):
    solar_kwp: float = Field(default=0, ge=0, le=5000)
    grid_name: str = Field(default="Custom scenario", min_length=1, max_length=80)
    grid_basis: str = Field(default="User-supplied scenario factors", max_length=400)
    grid_factors: List[GridWindow] = Field(min_length=1, max_length=dispatch.MAX_WINDOWS)
    state_tariff: UserTariff | None = None
    frontier_points: int = Field(default=3, ge=0, le=dispatch.MAX_FRONTIER_POINTS)


def _dispatch(s, now, body: DispatchRequest):
    default = services._schedule(s, now)   # cached default plan: plan day and base-load forecast
    day = date.fromisoformat(default["day"])
    index = pd.DatetimeIndex(pd.to_datetime([p["ts"] for p in default["load"]]))
    base = np.array([float(p["base_kw"] or 0.0) for p in default["load"]])
    kwp = float(body.solar_kwp)
    pv = renewables.pv_profile(index, kwp, s.cfg).to_numpy() if kwp > 0 else None
    # Same constructor and mould supply as the default plan; only PV differs.
    inp = scheduler.inputs_from_config(s.cfg, day, base_load_kw=base, pv_kw=pv)
    grid = dispatch.grid_scenario(body.grid_name, [(w.start_hour, w.end_hour, w.t_co2_per_mwh) for w in body.grid_factors],
                                  body.grid_basis or "User-supplied scenario factors")
    state = None
    if body.state_tariff is not None:
        t = body.state_tariff
        state = dispatch.tariff_scenario(t.name, [(w.start_hour, w.end_hour, w.rs_per_unit) for w in t.windows], t.billing_unit)
    result = default["result"]
    plan = (result["starts"], result["power_supply"]) if result["status"] in ("optimal", "time_limit") and result["starts"] else None
    out = dispatch.experiment(inp, grid, state, frontier_points=body.frontier_points, default_plan=plan)
    out.update(solar_kwp=kwp, default_plan_solar_kwp=default["inputs"].get("solar_kwp", 0),
               default_plan_id=default.get("plan_id"), day_label=default.get("day_label"),
               bands=default.get("bands"), stored=False,
               note=("Experiment only: not stored, not sent and not approvable. The default next-day plan and its "
                     "saving are unchanged."))
    return out


@router.get("/schedule/dispatch/presets")
def dispatch_presets(ctx=Depends(context)):
    """Grid-factor scenario presets and the configured tariff windows (no solve)."""
    s, _ = ctx
    t = s.cfg.tariff
    return safe(dict(grid=[dict(key=k, **v) for k, v in dispatch.presets().items()],
                     configured_tariff=dict(name=t.name, billing_unit=t.billing_unit, status=t.status,
                                            windows=[dict(start_hour=a, end_hour=b, rs_per_unit=t.energy_rs_per_unit * m, band=n)
                                                     for n, a, b, m in t.bands]),
                     limits=dict(max_windows=dispatch.MAX_WINDOWS, max_ef_t_per_mwh=dispatch.MAX_EF_T_PER_MWH,
                                 max_rate_rs_per_unit=dispatch.MAX_RATE_RS_PER_KWH,
                                 max_frontier_points=dispatch.MAX_FRONTIER_POINTS),
                     assumptions=list(dispatch.ASSUMPTIONS), constraints=list(dispatch.CONSTRAINTS)), "modelled")


@router.post("/schedule/dispatch")
def dispatch_experiment(body: DispatchRequest, ctx=Depends(context), sid: str = Depends(require_session)):
    """Tariff vs grid-carbon plans for the next production day at the same throughput.

    Needs a session token (several MILP solves); identical requests are served from
    the snapshot cache. 422 for windows that are not contiguous over 0-24 h.
    """
    s, now = ctx
    key = ("schedule-dispatch", now, json.dumps(body.model_dump(), sort_keys=True))
    try:
        result = s.cached(key, lambda: _dispatch(s, now, body))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return safe(result, "modelled")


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
