import asyncio
import copy
import hashlib
import hmac
import importlib
import inspect
import json
import logging
import re
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
import pandas as pd
from urjalens.store import session_key
from .common import context, safe, session
from ..bot_data import DemoBotData
from .. import schemas

router = APIRouter()
log = logging.getLogger(__name__)
# Real WhatsApp users of the plant share one server-side session; browsers
# cannot select it (browser sessions must start with "demo-").
WEBHOOK_SESSION = "whatsapp"


def bot_module():
    try:
        module = importlib.import_module("urjalens_api.bot")
        return module if callable(getattr(module, "handle", None)) else None
    except ImportError:
        return None


def verify_signature(raw, header, secret):
    """Use the bot package's constant-time helper; identical fallback if absent."""
    try:
        from ..bot.webhook import verify_signature as helper
        return bool(helper(raw, header, secret))
    except ImportError:
        if not secret or not isinstance(header, str) or not re.fullmatch(r"sha256=[0-9a-fA-F]{64}", header):
            return False
        expected = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, header[7:].lower())


def conversation(inbound, s, now, sid):
    phone = inbound["phone"]
    data = DemoBotData(s, now, sid)
    stored_phone = session_key(sid, phone)
    lang = inbound.get("lang") or data.store().get_meta(f"bot.lang.{phone}", "en")
    incoming = dict(id=uuid4().hex, direction="in", ts=now.isoformat(), lang=lang, text=inbound.get("text") or inbound.get("button_id") or "")
    s.store.log_message("in", stored_phone, lang, incoming["text"], incoming)
    bot = bot_module()
    replies = bot.handle(inbound, data) if bot else [dict(text="Bot not available", lang=lang)]
    normalized = []
    for reply in replies:
        reply = dict(reply)
        reply.update(id=str(reply.get("id") or uuid4().hex), direction="out", ts=now.isoformat(), lang=reply.get("lang") or lang)
        reply.setdefault("text", "")
        s.store.log_message("out", stored_phone, reply["lang"], reply["text"], reply)
        normalized.append(reply)
    return dict(replies=normalized, lang=normalized[-1]["lang"] if normalized else lang)


@router.post("/whatsapp/simulate", response_model=schemas.BotReply, response_model_exclude_unset=True)
def simulate(body: schemas.Simulate, ctx=Depends(context), sid: str = Depends(session)):
    s, now = ctx
    return safe(conversation(body.model_dump(exclude_none=True), s, now, sid))


@router.get("/whatsapp/messages", response_model=schemas.Messages, response_model_exclude_unset=True)
def messages(phone: str = Query(min_length=1, max_length=64), ctx=Depends(context), sid: str = Depends(session)):
    s, now = ctx
    result = []
    for row in reversed(s.store.messages(session_key(sid, phone))):
        payload = row["payload"] or {}
        ts = pd.Timestamp(payload.get("ts", row["created_at"])).tz_convert("Asia/Kolkata")
        if ts <= now:
            result.append({**payload, "id": str(payload.get("id", row["id"])), "direction": row["direction"], "ts": ts.isoformat(), "text": row["text"], "lang": row["lang"]})
    return safe(dict(messages=result))


@router.get("/whatsapp/webhook", response_class=PlainTextResponse)
def verify(request: Request, ctx=Depends(context)):
    params, settings = request.query_params, ctx[0].settings
    token = params.get("hub.verify_token", "")
    if params.get("hub.mode") != "subscribe" or not settings.whatsapp_verify_token or not hmac.compare_digest(token.encode(), settings.whatsapp_verify_token.encode()):
        raise HTTPException(403, "Webhook verification failed")
    return params.get("hub.challenge", "")


def drop_duplicates(payload, store):
    """Remove messages whose provider message ID was already processed (retries)."""
    if not isinstance(payload, dict):
        return payload, 0
    payload = copy.deepcopy(payload)
    duplicates = 0
    for entry in payload.get("entry") or []:
        for change in (entry.get("changes") or []) if isinstance(entry, dict) else []:
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict) or not isinstance(value.get("messages"), list):
                continue
            kept = []
            for message in value["messages"]:
                message_id = message.get("id") if isinstance(message, dict) else None
                if isinstance(message_id, str) and message_id and not store.claim_message_id(message_id):
                    duplicates += 1
                    continue
                kept.append(message)
            value["messages"] = kept
    return payload, duplicates


async def process_webhook(payload, s, now):
    try:
        module = importlib.import_module("urjalens_api.bot.webhook")
        inbound = module.parse_meta_payload(payload)
        for item in inbound:
            async with s.webhook_lock:
                # handle is synchronous; run outside the event loop.
                reply = await asyncio.to_thread(conversation, item, s, now, WEBHOOK_SESSION)
            if s.settings.whatsapp_token and s.settings.whatsapp_phone_id:
                result = await asyncio.to_thread(module.send_via_graph, reply["replies"], item["phone"], s.settings)
                if inspect.isawaitable(result):
                    await result
    except ImportError:
        log.info("Bot webhook package unavailable; inbound payload not dispatched")
    except Exception:
        log.exception("WhatsApp dispatch failed")


@router.post("/whatsapp/webhook")
async def webhook(request: Request, tasks: BackgroundTasks, ctx=Depends(context, scope="function")):
    s, now = ctx
    secret = s.settings.whatsapp_app_secret
    # Fail closed: without an app secret no inbound payload can be authenticated.
    if not secret:
        raise HTTPException(503, "WhatsApp webhook disabled: WHATSAPP_APP_SECRET is not configured")
    raw = await request.body()
    if not verify_signature(raw, request.headers.get("X-Hub-Signature-256"), secret):
        raise HTTPException(401, "Invalid webhook signature")
    try:
        payload = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(422, "Invalid JSON payload") from exc
    payload, duplicates = drop_duplicates(payload, s.store)
    tasks.add_task(process_webhook, payload, s, now)
    return {"status": "ok", "duplicates": duplicates}
