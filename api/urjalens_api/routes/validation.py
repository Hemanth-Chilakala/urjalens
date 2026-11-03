from fastapi import APIRouter, Depends
from .common import context, safe
from .. import services, schemas
from ..settings import ROOT
router = APIRouter()


@router.get("/validation", response_model=schemas.Validation)
def validation(ctx=Depends(context)):
    s, now = ctx
    report = ROOT / "data" / "test_report.json"
    revision = report.stat().st_mtime_ns if report.exists() else None
    return safe(s.cached(("validation_response", now, revision), lambda: services.validation(s, now)))
