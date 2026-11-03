from fastapi import HTTPException, Request
import pandas as pd
from ..jsonsafe import numeric_blocks
from ..demo import TZ


async def context(request: Request):
    # Async lock spans dependency/endpoint worker-thread boundaries safely.
    async with request.app.state.request_lock:
        s = request.app.state.demo
        try:
            now = s.now(request.query_params.get("at"))
        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(422, str(exc)) from exc
        yield s, now


def bounds(s, now, start, end, days=7):
    def timestamp(value):
        try:
            ts = pd.Timestamp(value)
            if pd.isna(ts) or ts.tzinfo is None:
                raise ValueError("Timestamp needs a timezone offset")
            return ts.tz_convert(TZ)
        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(422, "Use timezone-aware ISO start/end") from exc
    lo = timestamp(start) if start else max(s.dataset.readings.index[0], now - pd.Timedelta(days=days))
    hi = timestamp(end) if end else now
    if hi < lo or (hi == lo and (start or end)):
        raise HTTPException(422, "end must be after start")
    return lo, min(hi, now)


def safe(value, provenance="simulated"):
    return numeric_blocks(value, provenance)
