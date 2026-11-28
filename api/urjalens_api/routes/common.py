import re
from fastapi import HTTPException, Request
import pandas as pd
from ..jsonsafe import numeric_blocks
from ..demo import TZ

# Browser sessions are "demo-<id>" (the web app uses demo-<12 hex> from
# localStorage). Other names (e.g. "whatsapp" for real webhook users) are
# reserved for the server, so a browser cannot read them.
SESSION_RE = re.compile(r"^demo-[A-Za-z0-9_-]{1,40}$")
DEFAULT_SESSION = "demo-public"


def session(request: Request) -> str:
    value = request.headers.get("X-Demo-Session")
    if value is None or value == "":
        return DEFAULT_SESSION
    if not SESSION_RE.fullmatch(value):
        raise HTTPException(422, "X-Demo-Session must look like demo-<id> (letters, digits, - or _)")
    return value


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
