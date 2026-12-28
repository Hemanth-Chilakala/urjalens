"""HTTP surface of the phone relay: /api/live. See ``urjalens_api.live``.

None of these handlers use ``common.context``, so a held poll never holds the
app's request lock, and all of them are ``async`` so none occupies a worker thread.
"""
import json
import os
from typing import Annotated, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..live import HOLD_S, MAX_BODY, PROTOCOL, Hub, LiveError

router = APIRouter(prefix="/live")
HOST_HEADER = "X-Live-Host"
PHONE_HEADER = "X-Live-Phone"
PROTOCOL_HEADER = "X-Live-Protocol"

Id = Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_.:-]+$")]
Clock = Annotated[str, Field(max_length=5, pattern=r"^\d{2}:\d{2}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Words(Strict):
    en: str = Field(max_length=700)
    ta: str = Field(max_length=700)
    hi: str = Field(max_length=700)


class Label(Strict):
    en: str = Field(max_length=60)
    ta: str = Field(max_length=60)
    hi: str = Field(max_length=60)


class Option(Strict):
    id: Id
    label: Label


class Advisory(Strict):
    id: Id
    kind: Id
    title: Label
    ask: Words
    text: Words
    options: list[Option] = Field(min_length=1, max_length=4)
    why: Words | None = None
    safety: Words | None = None
    pour: Words | None = None
    clock: Clock
    deadline: Clock
    allow_text: bool = True
    mode: Literal["first", "vote"] = "first"
    vote_s: float = Field(default=20, ge=5, le=60)


class State(Strict):
    phase: Literal["waiting", "running", "alert", "finishing", "result"]
    clock: Clock | None = None


class Branch(Strict):
    heats: int = Field(ge=0, le=99)
    kwh: float
    rs: float


class Check(Strict):
    id: Id
    ok: bool


class Outcome(Strict):
    none: Branch
    act: Branch
    credited: bool
    advised: bool = True
    reason: Id | None = None
    quiet: Id | None = None
    checks: list[Check] = Field(max_length=6)


class Publish(Strict):
    run: Id
    seq: int = Field(ge=1)
    state: State | None = None
    advisory: Advisory | None = None
    outcome: Outcome | None = None


class Offer(Strict):
    label: Label
    text: Label


class Settle(Strict):
    advisory_id: Id
    option: Id | None = None
    summary: Label | None = None
    decision_kind: Literal["accept", "modify", "reject", "overtime", "noreply"] | None = None
    minutes: int | None = Field(default=None, ge=0, le=120)
    start_clock: Clock | None = None
    reason: Literal["cannot_wait"] | None = None


class ReadText(Strict):
    advisory_id: Id
    label: str = Field(max_length=20)
    understood: bool
    summary: Label | None = None
    decision_kind: Literal["accept", "modify", "reject", "overtime"] | None = None
    minutes: int | None = Field(default=None, ge=0, le=120)
    start_clock: Clock | None = None
    note: Words | None = None
    offer: Offer | None = None
    reason: Literal["cannot_wait"] | None = None
    rev: int = Field(ge=1)


class ReplyIn(Strict):
    advisory_id: Id
    option: Id | None = None
    text: str | None = Field(default=None, max_length=200)


def hub(request: Request) -> Hub:
    state = request.app.state
    if getattr(state, "live_hub", None) is None:
        state.live_hub = Hub()
    return state.live_hub


def client(request: Request) -> str:
    """Caller address, for rate limits only; held in memory and never logged."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded and os.getenv("K_SERVICE"):
        # On Cloud Run the front end appends the real address last.
        return forwarded.rsplit(",", 1)[-1].strip()[:64]
    return request.client.host if request.client else "unknown"


async def body(request: Request, model):
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BODY:
            raise LiveError(413, "too_large", f"Message larger than {MAX_BODY} bytes.")
    try:
        return model.model_validate(json.loads(data or b"{}"))
    except (ValueError, ValidationError, RecursionError) as exc:
        raise LiveError(422, "invalid", "The message is not in the expected form.") from exc


def answer(payload, status=200):
    return JSONResponse(payload, status_code=status, headers={"Cache-Control": "no-store"})


def handled(fn):
    """Turn a LiveError into a small JSON body the pages can act on."""
    async def run(request: Request):
        try:
            return await fn(request)
        except LiveError as exc:
            headers = {"Cache-Control": "no-store"}
            if exc.retry_after:
                headers["Retry-After"] = str(exc.retry_after)
            return JSONResponse({"detail": exc.message, "error": exc.code}, status_code=exc.status, headers=headers)
    run.__name__, run.__doc__ = fn.__name__, fn.__doc__
    return run


def since(request: Request):
    raw = request.query_params.get("since", "")
    return int(raw) if raw.isascii() and raw.isdigit() and len(raw) < 16 else -1


def hold(request: Request):
    return 0.0 if request.query_params.get("hold") == "0" else HOLD_S


@router.post("/rooms", status_code=201)
@handled
async def create_room(request: Request):
    h = hub(request)
    protocol(request)
    room = h.create(client(request))
    return answer({**h.host_view(room), "host_token": room.host_token, "path": f"/phone/{room.code}"}, 201)


def _code(request):
    return request.path_params["code"]


def protocol(request: Request):
    """A lab screen from before the current decision protocol gets no room, so it runs without phones."""
    if request.headers.get(PROTOCOL_HEADER) != str(PROTOCOL):
        raise LiveError(403, "old_screen", "This lab screen is out of date. Reload the page to use phones.")


def host_room(request: Request):
    room = hub(request).host(_code(request), request.headers.get(HOST_HEADER))
    protocol(request)
    return room


@router.get("/rooms/{code}/host")
@handled
async def host_poll(request: Request):
    h = hub(request)
    token = request.headers.get(HOST_HEADER)
    room = host_room(request)
    h.limits.take("poll", token, 20, 5.0)
    held = await h.wait(room, since(request), "host", gone=request.is_disconnected, hold=hold(request))
    return answer({**h.host_view(room), "poll_after_ms": 0 if held else 500})


@router.post("/rooms/{code}/publish")
@handled
async def publish(request: Request):
    h = hub(request)
    room = host_room(request)
    msg = await body(request, Publish)
    ids = [o.id for o in msg.advisory.options] if msg.advisory else []
    if len(set(ids)) != len(ids):
        raise LiveError(422, "invalid", "Reply ids must differ.")
    h.publish(room, **{k: v.model_dump() if isinstance(v, BaseModel) else v for k, v in msg})
    return answer(h.host_view(room))


@router.post("/rooms/{code}/settle")
@handled
async def settle(request: Request):
    h = hub(request)
    room = host_room(request)
    msg = await body(request, Settle)
    h.settle(
        room,
        msg.advisory_id,
        msg.option,
        summary=msg.summary.model_dump() if msg.summary else None,
        decision_kind=msg.decision_kind,
        minutes=msg.minutes,
        start_clock=msg.start_clock,
        reason=msg.reason,
    )
    return answer(h.host_view(room))


@router.post("/rooms/{code}/read")
@handled
async def read_text(request: Request):
    h = hub(request)
    room = host_room(request)
    msg = await body(request, ReadText)
    h.read_text(
        room,
        msg.advisory_id,
        msg.label,
        msg.understood,
        msg.rev,
        summary=msg.summary.model_dump() if msg.summary else None,
        decision_kind=msg.decision_kind,
        minutes=msg.minutes,
        start_clock=msg.start_clock,
        note=msg.note.model_dump() if msg.note else None,
        offer=msg.offer.model_dump() if msg.offer else None,
        reason=msg.reason,
    )
    return answer(h.host_view(room))


@router.post("/rooms/{code}/close")
@handled
async def close(request: Request):
    h = hub(request)
    room = host_room(request)
    # The lab wants to stop an unused room. If a phone joined since its last poll, the room stays open.
    if request.query_params.get("unused") == "1" and room.joined_total:
        return answer(h.host_view(room))
    room.close(h.clock())
    return answer({"closed": True})


@router.post("/rooms/{code}/join")
@handled
async def join(request: Request):
    h = hub(request)
    room, phone = h.join(_code(request), client(request), request.headers.get(PHONE_HEADER))
    return answer({**h.phone_view(room, phone), "phone_token": phone.token})


@router.get("/rooms/{code}/phone")
@handled
async def phone_poll(request: Request):
    h = hub(request)
    room, phone = h.phone(_code(request), request.headers.get(PHONE_HEADER))
    h.limits.take("poll", phone.token, 20, 4.0)
    held = await h.wait(room, since(request), "phone", phone, gone=request.is_disconnected, hold=hold(request))
    return answer({**h.phone_view(room, phone), "poll_after_ms": 0 if held else 1000})


@router.post("/rooms/{code}/reply")
@handled
async def reply(request: Request):
    h = hub(request)
    room, phone = h.phone(_code(request), request.headers.get(PHONE_HEADER))
    msg = await body(request, ReplyIn)
    if (msg.option is None) == (msg.text is None):
        raise LiveError(422, "invalid", "Send either a button reply or a short text.")
    h.reply(room, phone, msg.advisory_id, msg.option, msg.text)
    return answer(h.phone_view(room, phone))
