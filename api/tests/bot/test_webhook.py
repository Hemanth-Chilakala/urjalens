import hashlib
import hmac
import logging
from types import SimpleNamespace

import httpx
import pytest

from bot import handle
from bot.webhook import build_graph_messages, parse_meta_payload, send_via_graph, verify_signature


def payload(messages=None, statuses=None):
    return {"object": "whatsapp_business_account", "entry": [{"id": "waba", "changes": [{"field": "messages", "value": {"messaging_product": "whatsapp", "messages": messages or [], "statuses": statuses or []}}]}]}


def test_parse_meta_text_button_list_and_status():
    sample = payload([
        {"from": "9191", "id": "wamid.1", "type": "text", "text": {"body": "வணக்கம்"}},
        {"from": "9192", "id": "wamid.2", "type": "interactive", "interactive": {"type": "button_reply", "button_reply": {"id": "done:a:b:c", "title": "Done"}}},
        {"from": "9193", "id": "wamid.3", "type": "interactive", "interactive": {"type": "list_reply", "list_reply": {"id": "lang:hi", "title": "हिन्दी", "description": "Hindi"}}},
    ], statuses=[{"id": "wamid.sent", "status": "delivered"}])
    assert parse_meta_payload(sample) == [{"phone": "9191", "text": "வணக்கம்"}, {"phone": "9192", "button_id": "done:a:b:c"}, {"phone": "9193", "button_id": "lang:hi"}]
    assert parse_meta_payload(payload(statuses=[{"status": "read"}])) == []


@pytest.mark.parametrize("sample", [{}, None, {"entry": None}, {"entry": [None, {"changes": None}]}, {"entry": [{"changes": [{"value": None}]}]}, payload([{"type": "text", "text": {"body": "hi"}}])])
def test_parse_malformed_payload(sample):
    assert parse_meta_payload(sample) == []


@pytest.mark.parametrize("message", [
    {"type": "audio", "audio": {"id": "media"}},
    {"type": "interactive", "interactive": None},
    {"type": "interactive", "interactive": {"type": "list_reply", "list_reply": None}},
    {"type": "text", "text": {"body": None}},
])
def test_unsupported_or_malformed_content_returns_help(data, message):
    inbound = parse_meta_payload(payload([{**message, "from": "9191"}]))
    assert inbound == [{"phone": "9191", "text": ""}]
    assert handle(inbound[0], data)[0]["buttons"][0]["id"] == "menu"


def test_graph_text_button_and_list_shapes():
    messages = [{"text": "Hello"}, {"text": "Action", "buttons": [{"id": "done:1", "title": "Done"}]}, {"text": "Choose", "list": {"title": "Menu", "rows": [{"id": "brief", "title": "Daily brief", "description": "Yesterday"}, {"id": "lang:ta", "title": "தமிழ்"}]}}]
    text, button, listing = build_graph_messages(messages, "9191")
    for body in (text, button, listing):
        assert body["messaging_product"] == "whatsapp" and body["to"] == "9191"
        assert body["recipient_type"] == "individual"
        assert "id" not in body and "ts" not in body
    assert text["type"] == "text" and text["text"] == {"body": "Hello", "preview_url": False}
    assert button["interactive"] == {"type": "button", "body": {"text": "Action"}, "action": {"buttons": [{"type": "reply", "reply": {"id": "done:1", "title": "Done"}}]}}
    assert listing["interactive"] == {"type": "list", "body": {"text": "Choose"}, "action": {"button": "Menu", "sections": [{"rows": messages[2]["list"]["rows"]}]}}


def test_graph_rejects_limit_violations():
    with pytest.raises(ValueError):
        build_graph_messages([{"text": "x" * 1025}], "9191")


def test_signature_known_vector():
    # Standard HMAC-SHA256 quick-brown-fox test vector.
    digest = "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
    body = b"The quick brown fox jumps over the lazy dog"
    assert verify_signature(body, "sha256=" + digest, "key")
    assert verify_signature(body, "sha256=" + digest.upper(), "key")
    assert not verify_signature(body + b"!", "sha256=" + digest, "key")
    assert not verify_signature(body, "sha256=" + digest, "wrong")


@pytest.mark.parametrize("header", [None, "", "sha1=123", "sha256=", "sha256=" + "z" * 64, "sha256=" + "0" * 63, "sha256=" + "0" * 65])
def test_signature_invalid_headers(header):
    assert not verify_signature(b"x", header, "key")


def test_empty_secret_is_disabled():
    body = b"{}"
    signature = hmac.new(b"", body, hashlib.sha256).hexdigest()
    assert not verify_signature(body, "sha256=" + signature, "")


def settings(**changes):
    return SimpleNamespace(**{**dict(whatsapp_token="test-secret-token", whatsapp_phone_id="123456", whatsapp_api_version="v21.0"), **changes})


def install_transport(monkeypatch, handler):
    original = httpx.Client
    seen_timeouts = []
    def factory(**kwargs):
        seen_timeouts.append(kwargs["timeout"])
        return original(transport=httpx.MockTransport(handler), **kwargs)
    monkeypatch.setattr("bot.webhook.httpx.Client", factory)
    return seen_timeouts


def test_send_graph_url_headers_timeout_and_order(monkeypatch):
    requests = []
    def receive(request):
        requests.append(request)
        return httpx.Response(200, json={"messages": [{"id": "wamid.sent"}]})
    timeouts = install_transport(monkeypatch, receive)
    assert send_via_graph([{"text": "one"}, {"text": "two"}], "9191", settings()) is None
    assert timeouts == [10.0]
    assert len(requests) == 2
    assert str(requests[0].url) == "https://graph.facebook.com/v21.0/123456/messages"
    assert requests[0].headers["authorization"] == "Bearer test-secret-token"
    assert b'"body":"one"' in requests[0].content
    assert b'"body":"two"' in requests[1].content


@pytest.mark.parametrize("error", ["http", "timeout", "connect"])
def test_delivery_errors_logged_not_raised(monkeypatch, caplog, error):
    count = []
    def receive(request):
        count.append(request)
        if error == "http":
            return httpx.Response(401, json={"error": "token rejected"})
        if error == "timeout":
            raise httpx.ReadTimeout("timeout test-secret-token", request=request)
        raise httpx.ConnectError("network test-secret-token", request=request)
    install_transport(monkeypatch, receive)
    with caplog.at_level(logging.ERROR):
        send_via_graph([{"text": "one"}, {"text": "two"}], "9191", settings())
    assert len(count) == 2
    assert "WhatsApp delivery failed" in caplog.text
    assert "test-secret-token" not in caplog.text


@pytest.mark.parametrize("config", [settings(whatsapp_token=""), settings(whatsapp_phone_id=""), settings(whatsapp_phone_id="../bad"), settings(whatsapp_api_version="bad")])
def test_delivery_skipped_without_valid_config(monkeypatch, config):
    def forbidden(**kwargs):
        pytest.fail("must not create network client")
    monkeypatch.setattr("bot.webhook.httpx.Client", forbidden)
    send_via_graph([{"text": "hello"}], "9191", config)


def test_default_api_version(monkeypatch):
    requests = []
    def receive(request):
        requests.append(request)
        return httpx.Response(200)
    install_transport(monkeypatch, receive)
    send_via_graph([{"text": "hello"}], "9191", SimpleNamespace(whatsapp_token="token", whatsapp_phone_id="123"))
    assert str(requests[0].url) == "https://graph.facebook.com/v21.0/123/messages"


def test_invalid_outbound_is_logged_without_network(monkeypatch, caplog):
    def forbidden(**kwargs):
        pytest.fail("must validate before creating client")
    monkeypatch.setattr("bot.webhook.httpx.Client", forbidden)
    with caplog.at_level(logging.ERROR):
        send_via_graph([{"text": ""}], "9191", settings())
    assert "ValueError" in caplog.text
