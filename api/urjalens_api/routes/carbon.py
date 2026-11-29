from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Response
from urjalens.carbon import passport_pdf
from .common import context, safe
from .. import services, schemas
router = APIRouter()
Period = Literal["last_30d", "reporting", "baseline"]


def _product(s, product):
    try:
        return services._product_key(s, product)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/carbon/products", response_model=list[schemas.Product])
def products(ctx=Depends(context)):
    return safe(services.carbon_products(ctx[0]), "assumption")


def _pinned(s, data_revision):
    # A share link carries the revision it was made from; a changed dataset must not
    # silently return different numbers under the same link.
    if data_revision is not None and data_revision != s.revision:
        raise HTTPException(409, f"This link was made from data revision {data_revision}; the current revision is {s.revision}. Open the Carbon page for a fresh link.")


@router.get("/carbon/passport.pdf")
def pdf(period: Period = "last_30d", product: str = "sg_fitting", data_revision: str | None = None, ctx=Depends(context)):
    s, now = ctx
    key = _product(s, product)
    _pinned(s, data_revision)

    def baseline_object():
        # The comparison is optional: an unavailable baseline never blocks the PDF.
        try:
            return services.passport_object(s, now, "baseline", key)[0]
        except ValueError:
            return None
    baseline = None if period == "baseline" else s.cached(("passport_baseline_object", now, key), baseline_object)

    def build():
        p, _, _, _ = services.passport_object(s, now, period, key)
        if p is None:
            raise HTTPException(422, "No complete matched heats of this grade in the requested period")
        return passport_pdf(p, s.cfg, baseline), p.passport_id, p.period_start, p.period_end
    cache_key = ("passport_pdf", now, period, key, baseline is not None, s.revision)
    content, passport_id, start, end = s.cached(cache_key, build)
    # The worksheet is pinned to the clock, data revision and full-day period it was computed from.
    return Response(content, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="UrjaLens_Carbon_Passport_{"" if key == s.cfg.carbon.default_product else key + "_"}{period}.pdf"',
                             "X-UrjaLens-Revision": s.revision, "X-UrjaLens-At": now.isoformat(),
                             "X-UrjaLens-Passport-Id": passport_id, "X-UrjaLens-Period": f"{start}/{end}"})


@router.get("/carbon/passport", response_model=schemas.CarbonPassport)
def passport(period: Period = "last_30d", product: str = "sg_fitting", data_revision: str | None = None, ctx=Depends(context)):
    s, now = ctx
    key = _product(s, product)
    _pinned(s, data_revision)
    result = s.cached(("passport_response", now, period, key), lambda: services.passport(s, now, period, key))
    return safe({**result, "data_revision": s.revision, "at": now.isoformat()})
