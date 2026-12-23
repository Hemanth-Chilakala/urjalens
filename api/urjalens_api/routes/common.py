import hashlib
import hmac
import re
import secrets
from fastapi import HTTPException, Request

TZ = "Asia/Kolkata"
_numeric_blocks = None

# Server-issued demo sessions (R2-D2). POST /api/demo/session returns an opaque
# token "<session_id>.<mac>", where session_id is "demo-<24 hex>" (random) and
# mac = HMAC-SHA256(SESSION_SECRET, session_id), first 32 hex. Mutations require
# it in SESSION_HEADER; reads accept it optionally. The anonymous read namespace
# (DEFAULT_SESSION) can never be written, and the server-side "whatsapp" session
# of real webhook users cannot be issued to a browser.
SESSION_HEADER = "X-UrjaLens-Session"
TOKEN_RE = re.compile(r"^(demo-[0-9a-f]{24})\.([0-9a-f]{32})$")
DEFAULT_SESSION = "demo-public"


class SessionError(Exception):
    """401 with a JSON body {detail, error, header, issue}; see main.session_error."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


def _mac(settings, session_id):
    return hmac.new(settings.session_key_bytes(), b"urjalens-session-v1:" + session_id.encode(), hashlib.sha256).hexdigest()[:32]


def issue_session(settings):
    session_id = "demo-" + secrets.token_hex(12)
    return session_id, f"{session_id}.{_mac(settings, session_id)}"


def verify_token(settings, token):
    """The session id of a valid token, else None."""
    match = TOKEN_RE.fullmatch(token or "")
    if not match or not hmac.compare_digest(match.group(2), _mac(settings, match.group(1))):
        return None
    return match.group(1)


def require_session(request: Request) -> str:
    """Mutations: a valid server-issued token, or 401. Never a shared fallback."""
    token = request.headers.get(SESSION_HEADER)
    if not token:
        raise SessionError("session_required", f"This action needs a demo session: call POST /api/demo/session and send its token in {SESSION_HEADER}.")
    sid = verify_token(request.app.state.settings, token)
    if sid is None:
        raise SessionError("invalid_session", f"The {SESSION_HEADER} token is not valid on this server (it may predate a restart). Request a new one from POST /api/demo/session.")
    return sid


def session(request: Request) -> str:
    """Reads: the caller's session when a token is sent, else the read-only anonymous view."""
    if not request.headers.get(SESSION_HEADER):
        return DEFAULT_SESSION
    return require_session(request)


def scope_of(sid):
    """Plan visibility scope for a session; the anonymous view uses the public scope."""
    return None if sid in (None, DEFAULT_SESSION) else sid


async def wait_for_demo(app):
    """Wait until background startup completes; raise 503 if startup failed."""
    ready = getattr(app.state, "ready_event", None)
    if ready is not None and not ready.is_set():
        await ready.wait()
    if getattr(app.state, "boot_error", None) is not None:
        raise HTTPException(503, "Service unavailable: demo state failed to initialize")
    return app.state.demo


async def context(request: Request):
    # Wait for background DemoState startup before taking the request lock.
    await wait_for_demo(request.app)
    # Async lock spans dependency/endpoint worker-thread boundaries safely.
    async with request.app.state.request_lock:
        s = request.app.state.demo
        try:
            now = s.now(request.query_params.get("at"))
        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(422, str(exc)) from exc
        yield s, now


def bounds(s, now, start, end, days=7):
    import pandas as pd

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
    global _numeric_blocks
    if _numeric_blocks is None:
        from ..jsonsafe import numeric_blocks
        _numeric_blocks = numeric_blocks
    return _numeric_blocks(value, provenance)


def public_disabled(request: Request, what: str):
    if request.app.state.settings.public_demo:
        raise HTTPException(403, f"{what} is disabled on the public demo")
