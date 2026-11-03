"""Meta Cloud API adapter. No FastAPI import, credentials, or global client."""

from __future__ import annotations

import hashlib
import hmac
import logging
import re

import httpx

from .limits import validate_message

logger = logging.getLogger(__name__)


def _objects(value: object) -> list[dict]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def parse_meta_payload(payload: dict) -> list[dict]:
    """Extract supported user messages, never delivery/read status callbacks.

    Unsupported audio/media is deliberately converted to empty text so the bot
    can return help. The adapter does not invent transcripts or language prefs.
    """
    if not isinstance(payload, dict):
        return []
    inbounds = []
    for entry in _objects(payload.get("entry")):
        for change in _objects(entry.get("changes")):
            value = change.get("value")
            if not isinstance(value, dict):
                continue
            for message in _objects(value.get("messages")):
                phone = message.get("from")
                if not isinstance(phone, str) or not phone:
                    continue
                inbound = {"phone": phone}
                kind = message.get("type")
                if kind == "text":
                    body = message.get("text")
                    inbound["text"] = body.get("body", "") if isinstance(body, dict) else ""
                    if not isinstance(inbound["text"], str):
                        inbound["text"] = ""
                elif kind == "interactive":
                    interactive = message.get("interactive")
                    interactive = interactive if isinstance(interactive, dict) else {}
                    reply_kind = interactive.get("type")
                    reply = interactive.get(reply_kind) if reply_kind in ("button_reply", "list_reply") else None
                    if isinstance(reply, dict) and isinstance(reply.get("id"), str) and reply["id"]:
                        inbound["button_id"] = reply["id"]
                    else:
                        inbound["text"] = ""
                elif kind == "button":
                    # Template quick replies use a separate Meta message shape.
                    reply = message.get("button")
                    reply = reply if isinstance(reply, dict) else {}
                    inbound["button_id"] = reply.get("payload", "") if isinstance(reply.get("payload", ""), str) else ""
                else:
                    inbound["text"] = ""
                inbounds.append(inbound)
    return inbounds


def build_graph_messages(messages: list[dict], phone: str) -> list[dict]:
    bodies = []
    for message in messages:
        validate_message(message)
        body = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": phone}
        if message.get("buttons"):
            body.update(type="interactive", interactive={"type": "button", "body": {"text": message["text"]}, "action": {"buttons": [{"type": "reply", "reply": {"id": b["id"], "title": b["title"]}} for b in message["buttons"]]}})
        elif message.get("list"):
            listing = message["list"]
            body.update(type="interactive", interactive={"type": "list", "body": {"text": message["text"]}, "action": {"button": listing["title"], "sections": [{"rows": [{key: row[key] for key in ("id", "title", "description") if key in row} for row in listing["rows"]]}]}})
        else:
            body.update(type="text", text={"body": message["text"], "preview_url": False})
        bodies.append(body)
    return bodies


def send_via_graph(messages: list[dict], phone: str, settings) -> None:
    """Best-effort ordered delivery. Do not log tokens, phone numbers or bodies.

    No automatic retry: Meta may have accepted a request before a timeout. Retry
    and webhook deduplication belong in a durable delivery layer, outside this bot.
    """
    token = getattr(settings, "whatsapp_token", "")
    phone_id = getattr(settings, "whatsapp_phone_id", "")
    if not token or not phone_id:
        logger.info("WhatsApp delivery skipped: credentials are not configured")
        return
    version = getattr(settings, "whatsapp_api_version", None) or "v21.0"
    if not re.fullmatch(r"v[0-9]+\.[0-9]+", str(version)) or not re.fullmatch(r"[0-9]+", str(phone_id)):
        logger.error("WhatsApp delivery skipped: invalid API version or phone ID")
        return
    try:
        bodies = build_graph_messages(messages, phone)
        with httpx.Client(timeout=10.0) as client:
            for body in bodies:
                try:
                    response = client.post(f"https://graph.facebook.com/{version}/{phone_id}/messages", headers={"Authorization": f"Bearer {token}"}, json=body)
                    response.raise_for_status()
                except httpx.HTTPStatusError as exc:
                    logger.error("WhatsApp delivery failed: HTTP %s", exc.response.status_code)
                except httpx.HTTPError as exc:
                    logger.error("WhatsApp delivery failed: %s", type(exc).__name__)
    except Exception as exc:
        # Delivery must never break webhook acknowledgement, even for invalid
        # caller-supplied messages or a client setup/cleanup failure.
        logger.error("WhatsApp delivery failed: %s", type(exc).__name__)


def verify_signature(raw_body: bytes, header: str | None, app_secret: str) -> bool:
    """Reject missing/invalid headers and disabled secrets; constant-time digest."""
    if not app_secret or not isinstance(header, str) or not re.fullmatch(r"sha256=[0-9a-fA-F]{64}", header):
        return False
    expected = hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header[7:].lower())
