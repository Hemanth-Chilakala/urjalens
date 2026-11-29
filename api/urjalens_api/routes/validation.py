from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
from ..settings import ROOT
router = APIRouter()


@router.get("/validation", response_model=schemas.Validation)
def validation(ctx=Depends(context)):
    s, now = ctx
    # Recompute when either test report changes (data/ override or the shipped docs/ copy).
    revision = tuple(p.stat().st_mtime_ns if p.exists() else None for p in (ROOT / "data" / "test_report.json", ROOT / "docs" / "test_report.json"))
    result = s.cached(("validation_response", now, revision), lambda: services.validation(s, now))
    # The sensitivity table may be computed after this response was cached.
    return safe({**result, "sensitivity": services.schedule_sensitivity(s, compute=False)})
