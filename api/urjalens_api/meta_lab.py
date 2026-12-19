"""Meta WhatsApp test-number lab. Nothing in this module sends a WhatsApp message.

Three tools, used by ``scripts/meta_lab.py`` and ``tests/test_meta_lab.py``:

1. ``config_checks``: inspects the WhatsApp settings in an environment mapping
   and reports presence and format only, never values.
2. ``live_preflight``: opt-in, read-only Graph API calls (phone number metadata
   and, with a WABA ID, the webhook app subscription). A guard transport refuses
   every request that is not an HTTPS GET to graph.facebook.com, so this path
   cannot send a message.
3. ``MetaLab``: runs the real FastAPI app in-process with fake credentials,
   posts Meta-shaped signed webhooks (messages and delivery/read receipts) and
   records the bot's outbound Graph requests on a mock transport. No network.
"""

from __future__ import annotations

import copy
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Callable, Iterable, Mapping
from uuid import uuid4

import httpx

GRAPH_HOST = "graph.facebook.com"
# The adapter's default when settings carry no whatsapp_api_version. Settings has
# no such field and does not read WHATSAPP_API_VERSION, so this is what runs.
EFFECTIVE_GRAPH_VERSION = "v21.0"
# Graph API version expiry dates, from Meta's changelog
# (https://developers.facebook.com/docs/graph-api/changelog/versions), checked 2026-12-19.
GRAPH_VERSION_EXPIRY = {
    "v21.0": date(2027, 1, 21),
    "v22.0": date(2027, 5, 20),
    "v23.0": date(2027, 10, 8),
    "v24.0": date(2028, 2, 18),
    "v25.0": date(2028, 7, 29),
}
VERSION_WARN_DAYS = 90
VERSION_RE = re.compile(r"v[0-9]+\.[0-9]+")
DIGITS_RE = re.compile(r"[0-9]+")

# Common Graph / Cloud API error codes for a test-number setup.
GRAPH_ERROR_HINTS = {
    190: "access token invalid or expired (dashboard temporary tokens last about 24 hours)",
    100: "invalid parameter or object ID: check WHATSAPP_PHONE_ID / the WABA ID",
    10: "permission denied: the token lacks whatsapp_business_messaging or whatsapp_business_management",
    200: "permission denied: the token lacks whatsapp_business_messaging or whatsapp_business_management",
    4: "app-level rate limit reached",
    80007: "WhatsApp Business Account rate limit reached",
    131030: "recipient is not in the test number's allowed recipient list",
    131047: "the 24-hour customer service window is closed: only a template can be sent",
    133010: "the business phone number is not registered with the Cloud API",
}

# Fake, local-only credentials for the in-process lab. Never real values.
LAB_APP_SECRET = "meta-lab-app-secret"
LAB_VERIFY_TOKEN = "meta-lab-verify-token"
LAB_TOKEN = "meta-lab-fake-access-token"
LAB_PHONE_ID = "100000000000001"
LAB_WABA_ID = "200000000000002"
LAB_DISPLAY_NUMBER = "15550000000"
LAB_USER = "910000000001"  # fictional supervisor number

GRAPH_MODES = ("ok", "expired_token", "not_allowed", "timeout")


@dataclass
class Check:
    name: str
    status: str  # "ok" | "warn" | "fail" | "skip"
    detail: str

    @property
    def failed(self) -> bool:
        return self.status == "fail"


def _flag(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes", "on")


def _set(value: str | None) -> str:
    return f"set ({len(value)} characters)" if value else "not set"


def mask_number(number: object) -> str:
    text = re.sub(r"[^0-9]", "", str(number or ""))
    return "***" + text[-4:] if len(text) > 4 else "***"


def redact(text: str, hidden: Iterable[str]) -> str:
    for value in hidden:
        if value:
            text = text.replace(value, "[redacted]")
    return text


def version_check(version: str, today: date) -> Check:
    name = "graph_api_version"
    if not VERSION_RE.fullmatch(str(version)):
        return Check(name, "fail", f"{version!r} is not a Graph version like v21.0; delivery is skipped")
    expiry = GRAPH_VERSION_EXPIRY.get(version)
    if expiry is None:
        newest = max(GRAPH_VERSION_EXPIRY, key=lambda v: tuple(int(p) for p in v[1:].split(".")))
        newer = tuple(int(p) for p in version[1:].split(".")) > tuple(int(p) for p in newest[1:].split("."))
        return Check(name, "ok" if newer else "warn", f"{version}: not in the lab's expiry table (checked 2026-12-19)")
    days = (expiry - today).days
    if days <= 0:
        return Check(name, "fail", f"{version} expired on {expiry.isoformat()}; Graph calls on it fail")
    if days <= VERSION_WARN_DAYS:
        return Check(name, "warn", f"{version} expires on {expiry.isoformat()} ({days} days); the adapter has no setting to change it")
    return Check(name, "ok", f"{version} supported until {expiry.isoformat()}")


def config_checks(env: Mapping[str, str], today: date | None = None) -> list[Check]:
    """Presence/format checks for a real test-number run. Reports no values."""
    today = today or date.today()
    checks = []
    public = _flag(env.get("PUBLIC_DEMO"))
    checks.append(Check("public_demo", "fail" if public else "ok",
                        "PUBLIC_DEMO=1: GET and POST /api/whatsapp/webhook return 403" if public else "off: the webhook routes are enabled"))
    secret = env.get("WHATSAPP_APP_SECRET", "")
    if not secret:
        checks.append(Check("app_secret", "fail", "not set: POST /api/whatsapp/webhook returns 503 (fail closed)"))
    else:
        shape = "" if re.fullmatch(r"[0-9a-fA-F]{32}", secret) else "; Meta app secrets are usually 32 hex characters"
        checks.append(Check("app_secret", "warn" if shape else "ok", _set(secret) + shape))
    verify = env.get("WHATSAPP_VERIFY_TOKEN", "")
    checks.append(Check("verify_token", "ok" if verify else "fail",
                        _set(verify) if verify else "not set: Meta's GET verification handshake gets 403"))
    token = env.get("WHATSAPP_TOKEN", "")
    checks.append(Check("access_token", "ok" if token else "warn",
                        _set(token) if token else "not set: inbound messages are handled but replies are not delivered"))
    phone_id = env.get("WHATSAPP_PHONE_ID", "")
    if not phone_id:
        checks.append(Check("phone_number_id", "warn", "not set: replies are not delivered"))
    elif not DIGITS_RE.fullmatch(phone_id):
        checks.append(Check("phone_number_id", "fail", "not all digits: the adapter skips delivery"))
    else:
        checks.append(Check("phone_number_id", "ok", f"set ({len(phone_id)} digits)"))
    if env.get("WHATSAPP_API_VERSION"):
        checks.append(Check("api_version_env", "warn", "WHATSAPP_API_VERSION is set but Settings does not read it; the adapter uses "
                            + EFFECTIVE_GRAPH_VERSION))
    checks.append(version_check(EFFECTIVE_GRAPH_VERSION, today))
    if _flag(env.get("HEAT_LOG_WRITES")) and not public:
        checks.append(Check("heat_log_writes", "warn", "HEAT_LOG_WRITES=1: heat logs sent from a real phone write the plant heat log"))
    return checks


def describe_graph_error(response: httpx.Response) -> str:
    """Status, Graph error code and a hint. The Graph message text is omitted."""
    try:
        body = response.json()
    except ValueError:
        body = None
    error = body.get("error") if isinstance(body, dict) else None
    if not isinstance(error, dict):
        return f"HTTP {response.status_code} (no Graph error body)"
    code = error.get("code")
    parts = [f"HTTP {response.status_code}", f"code {code}"]
    if error.get("error_subcode") is not None:
        parts.append(f"subcode {error.get('error_subcode')}")
    if isinstance(error.get("type"), str):
        parts.append(error["type"])
    text = ", ".join(str(p) for p in parts)
    hint = GRAPH_ERROR_HINTS.get(code) if isinstance(code, int) else None
    if hint:
        text += f": {hint}"
    if isinstance(error.get("fbtrace_id"), str):
        text += f" (fbtrace_id {error['fbtrace_id']})"
    return text


class ReadOnlyViolation(RuntimeError):
    """A preflight request that is not an HTTPS GET to graph.facebook.com."""


class ReadOnlyGraphTransport(httpx.BaseTransport):
    """Forwards only HTTPS GET requests to graph.facebook.com; refuses the rest."""

    def __init__(self, inner: httpx.BaseTransport | None = None):
        self.inner = inner or httpx.HTTPTransport()
        self.seen: list[tuple[str, str]] = []

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        if request.method != "GET" or request.url.scheme != "https" or request.url.host != GRAPH_HOST:
            raise ReadOnlyViolation(f"preflight refused {request.method} {request.url.scheme}://{request.url.host}")
        self.seen.append((request.method, request.url.path))
        return self.inner.handle_request(request)

    def close(self) -> None:
        self.inner.close()


def live_preflight(env: Mapping[str, str], *, api_version: str = EFFECTIVE_GRAPH_VERSION, waba_id: str | None = None,
                   transport: httpx.BaseTransport | None = None, timeout: float = 10.0) -> list[Check]:
    """Read-only Graph calls with the configured token. The caller must opt in.

    GET /{version}/{phone_id}: proves the token can read the test number.
    GET /{version}/{waba_id}/subscribed_apps: shows whether webhooks can arrive.
    """
    token = env.get("WHATSAPP_TOKEN", "")
    phone_id = env.get("WHATSAPP_PHONE_ID", "")
    hidden = [token, env.get("WHATSAPP_APP_SECRET", ""), env.get("WHATSAPP_VERIFY_TOKEN", "")]
    if not VERSION_RE.fullmatch(api_version):
        return [Check("graph_preflight", "fail", f"{api_version!r} is not a Graph version like v21.0")]
    if not token or not phone_id or not DIGITS_RE.fullmatch(phone_id):
        return [Check("graph_preflight", "skip", "needs WHATSAPP_TOKEN and a numeric WHATSAPP_PHONE_ID")]
    if waba_id is not None and not DIGITS_RE.fullmatch(waba_id):
        return [Check("graph_preflight", "fail", "the WABA ID must be digits")]
    base = f"https://{GRAPH_HOST}/{api_version}"
    calls: list[tuple[str, str, dict, Callable[[dict], Check]]] = [
        ("phone_number", f"{base}/{phone_id}", {"fields": "display_phone_number,verified_name,quality_rating"}, _phone_check),
    ]
    if waba_id:
        calls.append(("webhook_subscription", f"{base}/{waba_id}/subscribed_apps", {}, _subscription_check))
    checks = []
    guard = ReadOnlyGraphTransport(transport)
    with httpx.Client(transport=guard, timeout=timeout, headers={"Authorization": f"Bearer {token}"}) as client:
        for name, url, params, judge in calls:
            try:
                response = client.get(url, params=params)
                response.raise_for_status()
                body = response.json()
                checks.append(judge(body if isinstance(body, dict) else {}))
            except httpx.HTTPStatusError as exc:
                checks.append(Check(name, "fail", redact(describe_graph_error(exc.response), hidden)))
            except httpx.HTTPError as exc:
                checks.append(Check(name, "fail", f"network error: {type(exc).__name__}"))
            except ValueError:
                checks.append(Check(name, "fail", "Graph returned a non-JSON body"))
    for check in checks:
        check.detail = redact(check.detail, hidden)
    return checks


def _phone_check(body: dict) -> Check:
    name = body.get("verified_name")
    quality = body.get("quality_rating")
    detail = f"readable: {mask_number(body.get('display_phone_number'))}"
    if isinstance(name, str) and name:
        detail += f", verified name {name!r}"
    if isinstance(quality, str) and quality:
        detail += f", quality {quality}"
    return Check("phone_number", "ok", detail)


def _subscription_check(body: dict) -> Check:
    apps = body.get("data") if isinstance(body.get("data"), list) else []
    if not apps:
        return Check("webhook_subscription", "warn", "no app is subscribed to this WABA: webhook events will not arrive")
    return Check("webhook_subscription", "ok", f"{len(apps)} app(s) subscribed")


# Signed Meta payloads ------------------------------------------------------

def sign(raw: bytes, secret: str) -> str:
    """The X-Hub-Signature-256 header Meta sends: HMAC-SHA256 of the raw body."""
    return "sha256=" + hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()


def _envelope(value: dict) -> dict:
    base = {"messaging_product": "whatsapp", "metadata": {"display_phone_number": LAB_DISPLAY_NUMBER, "phone_number_id": LAB_PHONE_ID}}
    return {"object": "whatsapp_business_account",
            "entry": [{"id": LAB_WABA_ID, "changes": [{"field": "messages", "value": {**base, **value}}]}]}


def new_message_id() -> str:
    return "wamid.lab-" + uuid4().hex


def message_payload(message: dict, phone: str = LAB_USER, message_id: str | None = None) -> dict:
    message = {"from": phone, "id": message_id or new_message_id(), "timestamp": str(int(time.time())), **message}
    return _envelope({"contacts": [{"profile": {"name": "Lab supervisor"}, "wa_id": phone}], "messages": [message]})


def text_payload(text: str, phone: str = LAB_USER, message_id: str | None = None) -> dict:
    return message_payload({"type": "text", "text": {"body": text}}, phone, message_id)


def button_reply_payload(button_id: str, title: str = "Reply", phone: str = LAB_USER, message_id: str | None = None) -> dict:
    """An interactive reply button tap (session message buttons)."""
    reply = {"type": "button_reply", "button_reply": {"id": button_id, "title": title}}
    return message_payload({"type": "interactive", "interactive": reply}, phone, message_id)


def template_button_payload(payload: str, text: str = "Open", phone: str = LAB_USER, message_id: str | None = None) -> dict:
    """A template quick-reply tap; Meta uses type "button" with button.payload."""
    return message_payload({"type": "button", "button": {"payload": payload, "text": text}}, phone, message_id)


def status_payload(statuses: Iterable[str] = ("sent", "delivered", "read"), phone: str = LAB_USER, message_id: str | None = None) -> dict:
    """Delivery/read receipts for an outbound message. The bot must ignore them."""
    message_id = message_id or new_message_id()
    now = str(int(time.time()))
    return _envelope({"statuses": [{"id": message_id, "status": s, "timestamp": now, "recipient_id": phone} for s in statuses]})


def encode(payload: dict) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


# Mock Graph transport ------------------------------------------------------

@dataclass
class GraphRecorder:
    """Answers the bot's outbound Graph calls locally and records them."""

    mode: str = "ok"
    requests: list[dict] = field(default_factory=list)

    def handler(self, request: httpx.Request) -> httpx.Response:
        try:
            body = json.loads(request.content or b"null")
        except ValueError:
            body = None
        self.requests.append({"method": request.method, "url": str(request.url),
                              "authorization": request.headers.get("authorization", ""), "body": body})
        if self.mode == "timeout":
            raise httpx.ReadTimeout("lab timeout", request=request)
        if self.mode == "expired_token":
            return httpx.Response(401, json={"error": {"message": "Error validating access token", "type": "OAuthException", "code": 190, "fbtrace_id": "lab"}})
        if self.mode == "not_allowed":
            return httpx.Response(400, json={"error": {"message": "Recipient phone number not in allowed list", "type": "OAuthException", "code": 131030, "fbtrace_id": "lab"}})
        to = body.get("to") if isinstance(body, dict) else None
        return httpx.Response(200, json={"messaging_product": "whatsapp", "contacts": [{"input": to, "wa_id": to}],
                                         "messages": [{"id": "wamid.out-" + uuid4().hex[:12]}]})

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


class _HttpxProxy:
    """Stands in for the adapter's ``httpx`` module: every Client uses the mock."""

    def __init__(self, transport: httpx.BaseTransport):
        self._transport = transport

    def Client(self, *args, **kwargs):  # noqa: N802 - mirrors httpx.Client
        kwargs["transport"] = self._transport
        return httpx.Client(*args, **kwargs)

    def __getattr__(self, name):
        return getattr(httpx, name)


@contextmanager
def mock_graph(recorder: GraphRecorder):
    """Route the adapter's Graph client to ``recorder``; restore it afterwards."""
    from .bot import webhook as adapter
    original = adapter.httpx
    adapter.httpx = _HttpxProxy(recorder.transport())
    try:
        yield recorder
    finally:
        adapter.httpx = original


class _ListHandler(logging.Handler):
    def __init__(self):
        super().__init__(logging.INFO)
        self.lines: list[str] = []

    def emit(self, record):
        self.lines.append(record.getMessage())


LOGGERS = ("urjalens_api.bot.webhook", "urjalens_api.routes.whatsapp")


# In-process lab -------------------------------------------------------------

@dataclass
class Delivery:
    """One webhook POST: the acknowledgement and the Graph calls it caused."""

    status_code: int
    ack: dict | None
    outbound: list[dict]
    logs: list[str]

    @property
    def replies(self) -> list[str]:
        return [render_outbound(item["body"]) for item in self.outbound]


def render_outbound(body: object) -> str:
    """A one-line view of a Graph message body for the terminal."""
    if not isinstance(body, dict):
        return "(unreadable body)"
    if body.get("type") == "text":
        return (body.get("text") or {}).get("body", "")
    interactive = body.get("interactive") or {}
    text = (interactive.get("body") or {}).get("text", "")
    action = interactive.get("action") or {}
    if interactive.get("type") == "button":
        options = [f"[{b['reply']['title']} -> {b['reply']['id']}]" for b in action.get("buttons", [])]
        return text + "\n  " + " ".join(options)
    if interactive.get("type") == "list":
        rows = [row for section in action.get("sections", []) for row in section.get("rows", [])]
        return text + f"\n  list '{action.get('button', '')}': " + " ".join(f"[{r['title']} -> {r['id']}]" for r in rows)
    return json.dumps(body, ensure_ascii=False)


class MetaLab:
    """The real app in-process with fake credentials and a mock Graph transport.

    Settings are built explicitly, so real WHATSAPP_* environment values never
    reach the lab app. The webhook session store lives in ``workdir``.
    """

    def __init__(self, workdir: str | Path, *, demo_today: str | None = None, demo_at: str | None = None, graph_mode: str = "ok"):
        if graph_mode not in GRAPH_MODES:
            raise ValueError(f"graph_mode must be one of {GRAPH_MODES}")
        self.workdir = Path(workdir)
        self.demo_today, self.demo_at = demo_today, demo_at
        self.recorder = GraphRecorder(mode=graph_mode)
        self.logs = _ListHandler()
        self._stack: ExitStack | None = None
        self._last_payload: dict | None = None  # the retry scenario replays it
        self.client = None

    def __enter__(self):
        from fastapi.testclient import TestClient
        from .main import create_app
        from .settings import Settings
        self.workdir.mkdir(parents=True, exist_ok=True)
        self.settings = Settings(
            db_path=str(self.workdir / "meta_lab.db"), demo_today=self.demo_today, demo_at=self.demo_at,
            public_demo=False, heat_log_writes=False, ingest_api_key="", session_secret=secrets.token_hex(16),
            whatsapp_token=LAB_TOKEN, whatsapp_phone_id=LAB_PHONE_ID, whatsapp_verify_token=LAB_VERIFY_TOKEN,
            whatsapp_app_secret=LAB_APP_SECRET, log_level="WARNING", environment="lab", sensitivity_warmup=False)
        stack = ExitStack()
        try:
            stack.enter_context(mock_graph(self.recorder))
            for name in LOGGERS:
                logger = logging.getLogger(name)
                logger.addHandler(self.logs)
                stack.callback(logger.removeHandler, self.logs)
            self.client = stack.enter_context(TestClient(create_app(self.settings)))
        except BaseException:
            stack.close()
            raise
        self._stack = stack
        return self

    def __exit__(self, *exc):
        if self._stack is not None:
            self._stack.close()
            self._stack = None
        return False

    @property
    def store(self):
        return self.client.app.state.demo.store

    def history(self, phone: str = LAB_USER) -> list:
        from urjalens.store import session_key
        return self.store.messages(session_key("whatsapp", phone))

    def verify(self, token: str = LAB_VERIFY_TOKEN, challenge: str = "1158201444"):
        return self.client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": challenge})

    def post(self, payload: dict | bytes, *, signature: str | None = "valid") -> Delivery:
        """POST a webhook. ``signature``: "valid", None (no header), or a literal header."""
        raw = payload if isinstance(payload, bytes) else encode(payload)
        headers = {"Content-Type": "application/json"}
        if signature == "valid":
            headers["X-Hub-Signature-256"] = sign(raw, LAB_APP_SECRET)
        elif signature is not None:
            headers["X-Hub-Signature-256"] = signature
        sent, logged = len(self.recorder.requests), len(self.logs.lines)
        # TestClient runs the background dispatch before returning the response.
        response = self.client.post("/api/whatsapp/webhook", content=raw, headers=headers)
        try:
            ack = response.json()
        except ValueError:
            ack = None
        return Delivery(response.status_code, ack, copy.deepcopy(self.recorder.requests[sent:]), self.logs.lines[logged:])

    def send_text(self, text: str, phone: str = LAB_USER) -> Delivery:
        return self.post(text_payload(text, phone))

    def tap_button(self, button_id: str, phone: str = LAB_USER) -> Delivery:
        return self.post(button_reply_payload(button_id, phone=phone))

    def tap_template(self, payload: str, phone: str = LAB_USER) -> Delivery:
        return self.post(template_button_payload(payload, phone=phone))

    def receipt(self, statuses: Iterable[str] = ("sent", "delivered", "read"), phone: str = LAB_USER) -> Delivery:
        return self.post(status_payload(statuses, phone))


@contextmanager
def _temporarily(obj, **values):
    old = {key: getattr(obj, key) for key in values}
    for key, value in values.items():
        setattr(obj, key, value)
    try:
        yield
    finally:
        for key, value in old.items():
            setattr(obj, key, value)


@contextmanager
def _graph_mode(lab: MetaLab, mode: str):
    with _temporarily(lab.recorder, mode=mode):
        yield


def _expect(condition: bool, message: str):
    if not condition:
        raise AssertionError(message)


def _graph_shape(lab: MetaLab, delivery: Delivery, phone: str):
    _expect(delivery.outbound, "the bot made no Graph request")
    for item in delivery.outbound:
        _expect(item["method"] == "POST", "Graph send is not a POST")
        _expect(item["url"] == f"https://{GRAPH_HOST}/{EFFECTIVE_GRAPH_VERSION}/{LAB_PHONE_ID}/messages", f"unexpected URL {item['url']}")
        _expect(item["authorization"] == f"Bearer {LAB_TOKEN}", "missing bearer token")
        body = item["body"] or {}
        _expect(body.get("messaging_product") == "whatsapp" and body.get("to") == phone, "body is not addressed to the sender")
        _expect(body.get("type") in ("text", "interactive"), f"unexpected message type {body.get('type')}")


def _no_secret_in_logs(delivery: Delivery):
    for secret in (LAB_TOKEN, LAB_APP_SECRET):
        _expect(all(secret not in line for line in delivery.logs), "a credential appeared in the logs")


def _scenarios() -> list[tuple[str, Callable[[MetaLab], str]]]:
    def verify_ok(lab):
        r = lab.verify(challenge="1158201444")
        _expect(r.status_code == 200 and r.text == "1158201444", f"got {r.status_code}")
        return "challenge echoed"

    def verify_bad(lab):
        r = lab.verify(token="wrong")
        _expect(r.status_code == 403, f"got {r.status_code}")
        return "403 for a wrong verify token"

    def unsigned(lab):
        d = lab.post(text_payload("help"), signature=None)
        _expect(d.status_code == 401 and not d.outbound, f"got {d.status_code}, {len(d.outbound)} sends")
        return "401, nothing sent"

    def bad_signature(lab):
        payload = text_payload("help")
        d = lab.post(payload, signature=sign(encode(payload), "not-the-app-secret"))
        _expect(d.status_code == 401 and not d.outbound, f"got {d.status_code}, {len(d.outbound)} sends")
        return "401, nothing sent"

    def tampered_body(lab):
        payload = text_payload("help")
        header = sign(encode(payload), LAB_APP_SECRET)
        payload["entry"][0]["changes"][0]["value"]["messages"][0]["text"]["body"] = "brief"
        d = lab.post(payload, signature=header)
        _expect(d.status_code == 401 and not d.outbound, f"got {d.status_code}")
        return "401 when the body changes after signing"

    def signed_text(lab):
        before = len(lab.history())
        payload = text_payload("help")
        d = lab.post(payload)
        _expect(d.status_code == 200 and d.ack == {"status": "ok", "duplicates": 0}, f"ack {d.status_code} {d.ack}")
        _graph_shape(lab, d, LAB_USER)
        message_id = payload["entry"][0]["changes"][0]["value"]["messages"][0]["id"]
        _expect(lab.store.message_status(message_id) == "done", "message ID not marked done")
        _expect(len(lab.history()) >= before + 2, "conversation not logged in the whatsapp session")
        lab._last_payload = payload
        return f"200, {len(d.outbound)} Graph send(s) captured"

    def retry_duplicate(lab):
        payload = lab._last_payload
        if payload is None:
            payload = text_payload("help")
            lab.post(payload)
        d = lab.post(payload)
        _expect(d.status_code == 200 and d.ack == {"status": "ok", "duplicates": 1} and not d.outbound, f"ack {d.ack}, {len(d.outbound)} sends")
        return "Meta retry deduplicated, nothing re-sent"

    def interactive_reply(lab):
        d = lab.tap_button("menu")
        _expect(d.status_code == 200, f"got {d.status_code}")
        _graph_shape(lab, d, LAB_USER)
        return f"button_reply handled, {len(d.outbound)} send(s)"

    def template_reply(lab):
        d = lab.tap_template("brief")
        _expect(d.status_code == 200, f"got {d.status_code}")
        _graph_shape(lab, d, LAB_USER)
        return f"template quick reply handled, {len(d.outbound)} send(s)"

    def receipts(lab):
        before = len(lab.history())
        d = lab.receipt(("sent", "delivered", "read"))
        _expect(d.status_code == 200 and d.ack == {"status": "ok", "duplicates": 0}, f"ack {d.ack}")
        _expect(not d.outbound and len(lab.history()) == before, "a receipt reached the bot")
        return "sent/delivered/read acknowledged, bot not called"

    def invalid_json(lab):
        d = lab.post(b"{not json")
        _expect(d.status_code == 422 and not d.outbound, f"got {d.status_code}")
        return "422"

    def oversized(lab):
        raw = b'{"pad":"' + b"x" * (130 * 1024) + b'"}'
        d = lab.post(raw)
        _expect(d.status_code == 413 and not d.outbound, f"got {d.status_code}")
        return "413 above 128 KiB"

    def graph_expired_token(lab):
        with _graph_mode(lab, "expired_token"):
            d = lab.send_text("help")
        _expect(d.status_code == 200 and d.outbound, f"got {d.status_code}")
        _expect(any("HTTP 401" in line for line in d.logs), "the delivery failure was not logged")
        _no_secret_in_logs(d)
        return "ack 200, 'HTTP 401' logged, no credential in logs"

    def graph_not_allowed(lab):
        with _graph_mode(lab, "not_allowed"):
            d = lab.send_text("help")
        _expect(d.status_code == 200 and any("HTTP 400" in line for line in d.logs), "the delivery failure was not logged")
        _no_secret_in_logs(d)
        return "ack 200, 'HTTP 400' logged (131030 on a test number)"

    def graph_timeout(lab):
        with _graph_mode(lab, "timeout"):
            d = lab.send_text("help")
        _expect(d.status_code == 200 and any("ReadTimeout" in line for line in d.logs), "the timeout was not logged")
        _no_secret_in_logs(d)
        return "ack 200, ReadTimeout logged, no retry"

    def no_app_secret(lab):
        with _temporarily(lab.settings, whatsapp_app_secret=""):
            d = lab.send_text("help")
        _expect(d.status_code == 503 and not d.outbound, f"got {d.status_code}")
        return "503 fail closed"

    def no_token(lab):
        with _temporarily(lab.settings, whatsapp_token=""):
            d = lab.send_text("help")
        _expect(d.status_code == 200 and not d.outbound, f"got {d.status_code}, {len(d.outbound)} sends")
        return "handled, delivery skipped"

    def public_demo_guard(lab):
        with _temporarily(lab.settings, public_demo=True):
            v = lab.verify()
            d = lab.send_text("help")
        _expect(v.status_code == 403 and d.status_code == 403 and not d.outbound, f"got {v.status_code}/{d.status_code}")
        return "GET and POST 403 with PUBLIC_DEMO=1"

    return [(f.__name__, f) for f in (verify_ok, verify_bad, unsigned, bad_signature, tampered_body, signed_text, retry_duplicate,
                                      interactive_reply, template_reply, receipts, invalid_json, oversized, graph_expired_token,
                                      graph_not_allowed, graph_timeout, no_app_secret, no_token, public_demo_guard)]


SCENARIOS = tuple(name for name, _ in _scenarios())


def run_scenarios(lab: MetaLab, only: Iterable[str] | None = None) -> list[Check]:
    """Run the signed-webhook scenarios; each becomes an ok/fail Check."""
    wanted = set(only) if only else None
    checks = []
    for name, scenario in _scenarios():
        if wanted is not None and name not in wanted:
            continue
        try:
            checks.append(Check(name, "ok", scenario(lab)))
        except AssertionError as exc:
            checks.append(Check(name, "fail", str(exc)))
        except Exception as exc:  # report, keep running the rest
            checks.append(Check(name, "fail", f"{type(exc).__name__}: {redact(str(exc), (LAB_TOKEN, LAB_APP_SECRET))}"))
    return checks


def format_checks(checks: Iterable[Check]) -> str:
    return "\n".join(f"[{c.status.upper():4}] {c.name}: {c.detail}" for c in checks)
