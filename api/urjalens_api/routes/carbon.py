from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Response
from urjalens.carbon import passport_pdf
from .common import context, safe
from .. import services, schemas
router = APIRouter()
Period = Literal["last_30d", "reporting", "baseline"]


@router.get("/carbon/passport.pdf")
def pdf(period: Period = "last_30d", product: str = "default", ctx=Depends(context)):
    s, now = ctx
    def baseline_object():
        # The comparison is optional: an unavailable baseline never blocks the PDF.
        try:
            return services.passport_object(s, now, "baseline", product)[0]
        except ValueError:
            return None
    baseline = None if period == "baseline" else s.cached(("passport_baseline_object", now, product), baseline_object)
    def build():
        p, _, _, _ = services.passport_object(s, now, period, product)
        if p is None:
            raise HTTPException(422, "No complete matched heats in the requested period")
        return passport_pdf(p, s.cfg, baseline)
    key = ("passport_pdf", now, period, product, baseline is not None)
    return Response(s.cached(key, build), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="UrjaLens_Carbon_Passport_{period}.pdf"'})


@router.get("/carbon/passport", response_model=schemas.CarbonPassport)
def passport(period: Period = "last_30d", product: str = "default", ctx=Depends(context)):
    s, now = ctx
    return safe(s.cached(("passport_response", now, period, product), lambda: services.passport(s, now, period, product)))
