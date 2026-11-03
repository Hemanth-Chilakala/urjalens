import hashlib
import hmac
import importlib
import inspect
import json
import logging
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
import pandas as pd
from .common import context, safe
from ..bot_data import DemoBotData
from .. import schemas

router = APIRouter()
log = logging.getLogger(__name__)


def bot_module():
    try:
        module = importlib.import_module("urjalens_api.bot")
        return module if callable(getattr(module, "handle", None)) else None
    except ImportError:
        return None


def conversation(inbound, s, now):
    phone = inbound["phone"]
    lang = inbound.get("lang") or s.store.get_meta(f"bot.lang.{phone}", "en")
    incoming = dict(id=uuid4().hex, direction="in", ts=now.isoformat(), lang=lang, text=inbound.get("text") or inbound.get("button_id") or "")
    s.store.log_message("in", phone, lang, incoming["text"], incoming)
    bot = bot_module()
    replies = bot.handle(inbound, DemoBotData(s, now)) if bot else [dict(text="Bot not available", lang=lang)]
    normalized = []
    for reply in replies:
        reply = dict(reply)
        reply.update(id=str(reply.get("id") or uuid4().hex), direction="out", ts=now.isoformat(), lang=reply.get("lang") or lang)
        reply.setdefault("text", "")
        s.store.log_message("out", phone, reply["lang"], reply["text"], reply)
        normalized.append(reply)
    return dict(replies=normalized, lang=normalized[-1]["lang"] if normalized else lang)


@router.post("/whatsapp/simulate", response_model=schemas.BotReply, response_model_exclude_unset=True)
def simulate(body: schemas.Simulate, ctx=Depends(context)):
    s, now = ctx
    return safe(conversation(body.model_dump(exclude_none=True), s, now))


@router.get("/whatsapp/messages", response_model=schemas.Messages, response_model_exclude_unset=True)
def messages(phone: str | None = None, ctx=Depends(context)):
    s, now = ctx
    result = []
    for row in reversed(s.store.messages(phone)):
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


async def process_webhook(payload, s, now):
    try:
        module = importlib.import_module("urjalens_api.bot.webhook")
        inbound = module.parse_meta_payload(payload)
        for item in inbound:
            async with s.webhook_lock:
                # handle is synchronous; run outside the event loop.
                import asyncio
                reply = await asyncio.to_thread(conversation, item, s, now)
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
    raw = await request.body()
    if s.settings.whatsapp_app_secret:
        expected = "sha256=" + hmac.new(s.settings.whatsapp_app_secret.encode(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, request.headers.get("X-Hub-Signature-256", "")):
            raise HTTPException(401, "Invalid webhook signature")
    try:
        payload = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(422, "Invalid JSON payload") from exc
    tasks.add_task(process_webhook, payload, s, now)
    return {"status": "ok"}
