"""Meta WhatsApp test-number lab: config checks, read-only preflight, signed
webhook simulation on a mock Graph transport. No test touches the network."""
from datetime import date
import importlib.util
import io
import json
from pathlib import Path

import httpx
import pytest

from urjalens_api import meta_lab as lab
from urjalens_api.bot import webhook as adapter
from urjalens_api.bot.webhook import verify_signature

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "meta_lab.py"
TODAY = date(2026, 12, 19)
REAL = {
    "WHATSAPP_TOKEN": "EAAG-real-looking-token-value",
    "WHATSAPP_PHONE_ID": "123456789012345",
    "WHATSAPP_VERIFY_TOKEN": "verify-me-please",
    "WHATSAPP_APP_SECRET": "0123456789abcdef0123456789abcdef",
}


def by_name(checks):
    return {c.name: c for c in checks}


def script():
    spec = importlib.util.spec_from_file_location("meta_lab_script", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# Configuration checks -------------------------------------------------------

def test_config_checks_report_presence_never_values():
    checks = lab.config_checks(REAL, TODAY)
    text = lab.format_checks(checks)
    for value in REAL.values():
        assert value not in text
    named = by_name(checks)
    assert {named[k].status for k in ("public_demo", "app_secret", "verify_token", "access_token", "phone_number_id")} == {"ok"}
    assert not any(c.failed for c in checks)


def test_config_checks_fail_closed_cases():
    named = by_name(lab.config_checks({"PUBLIC_DEMO": "1", "WHATSAPP_PHONE_ID": "12-34"}, TODAY))
    assert named["public_demo"].failed and "403" in named["public_demo"].detail
    assert named["app_secret"].failed and "503" in named["app_secret"].detail
    assert named["verify_token"].failed
    assert named["access_token"].status == "warn"
    assert named["phone_number_id"].failed


def test_config_checks_flag_ignored_version_env_and_heat_log_writes():
    named = by_name(lab.config_checks({**REAL, "WHATSAPP_API_VERSION": "v25.0", "HEAT_LOG_WRITES": "1"}, TODAY))
    assert named["api_version_env"].status == "warn"
    assert named["heat_log_writes"].status == "warn"
    assert named["graph_api_version"].detail.startswith(lab.EFFECTIVE_GRAPH_VERSION)


@pytest.mark.parametrize("version, today, status", [
    ("v21.0", date(2026, 6, 1), "ok"),
    ("v21.0", TODAY, "warn"),            # expires 2027-01-21, 33 days later
    ("v21.0", date(2027, 1, 21), "fail"),
    ("v25.0", TODAY, "ok"),
    ("v99.0", TODAY, "ok"),              # newer than the table
    ("v20.0", TODAY, "warn"),            # older and unknown to the table
    ("21.0", TODAY, "fail"),
])
def test_version_check(version, today, status):
    assert lab.version_check(version, today).status == status


# Graph errors and the read-only guard --------------------------------------

@pytest.mark.parametrize("status, body, expected", [
    (401, {"error": {"message": "secret text", "type": "OAuthException", "code": 190, "fbtrace_id": "abc"}}, "code 190, OAuthException: access token invalid"),
    (400, {"error": {"code": 131030, "error_subcode": 2494010}}, "subcode 2494010: recipient is not in"),
    (500, None, "HTTP 500 (no Graph error body)"),
    (500, ["not", "a", "dict"], "HTTP 500 (no Graph error body)"),
])
def test_describe_graph_error(status, body, expected):
    response = httpx.Response(status, json=body) if body is not None else httpx.Response(status, text="<html>")
    text = lab.describe_graph_error(response)
    assert expected in text and "secret text" not in text


@pytest.mark.parametrize("method, url", [
    ("POST", "https://graph.facebook.com/v21.0/123/messages"),
    ("GET", "http://graph.facebook.com/v21.0/123"),
    ("GET", "https://example.com/v21.0/123"),
])
def test_read_only_transport_refuses_before_inner(method, url):
    inner = httpx.MockTransport(lambda request: pytest.fail("inner transport must not be reached"))
    with httpx.Client(transport=lab.ReadOnlyGraphTransport(inner)) as client:
        with pytest.raises(lab.ReadOnlyViolation):
            client.request(method, url)


def graph_mock(routes):
    seen = []

    def handler(request):
        seen.append(request)
        result = routes[request.url.path]
        if isinstance(result, Exception):
            raise result
        return result
    return httpx.MockTransport(handler), seen


def test_live_preflight_ok_uses_only_gets_and_hides_secrets():
    transport, seen = graph_mock({
        "/v21.0/123456789012345": httpx.Response(200, json={"display_phone_number": "+1 555 012 3456", "verified_name": "Test Number", "quality_rating": "GREEN", "id": "123456789012345"}),
        "/v21.0/999/subscribed_apps": httpx.Response(200, json={"data": [{"whatsapp_business_api_data": {"name": "lab"}}]}),
    })
    checks = by_name(lab.live_preflight(REAL, waba_id="999", transport=transport))
    assert checks["phone_number"].status == "ok" and "***3456" in checks["phone_number"].detail
    assert "555 012" not in checks["phone_number"].detail
    assert checks["webhook_subscription"].status == "ok"
    assert [r.method for r in seen] == ["GET", "GET"]
    assert seen[0].headers["authorization"] == "Bearer " + REAL["WHATSAPP_TOKEN"]
    assert seen[0].url.params["fields"] == "display_phone_number,verified_name,quality_rating"
    assert all(REAL["WHATSAPP_TOKEN"] not in c.detail for c in checks.values())


def test_live_preflight_errors_are_reported_not_raised():
    transport, _ = graph_mock({
        "/v21.0/123456789012345": httpx.Response(401, json={"error": {"message": "Bad token " + REAL["WHATSAPP_TOKEN"], "type": "OAuthException", "code": 190}}),
        "/v21.0/999/subscribed_apps": httpx.ConnectError("offline"),
    })
    checks = by_name(lab.live_preflight(REAL, waba_id="999", transport=transport))
    assert checks["phone_number"].failed and "code 190" in checks["phone_number"].detail
    assert checks["webhook_subscription"].failed and "ConnectError" in checks["webhook_subscription"].detail
    assert REAL["WHATSAPP_TOKEN"] not in lab.format_checks(checks.values())


def test_live_preflight_warns_without_subscription_and_handles_non_json():
    transport, _ = graph_mock({
        "/v21.0/123456789012345": httpx.Response(200, text="not json"),
        "/v21.0/999/subscribed_apps": httpx.Response(200, json={"data": []}),
    })
    checks = by_name(lab.live_preflight(REAL, waba_id="999", transport=transport))
    assert checks["phone_number"].failed and "non-JSON" in checks["phone_number"].detail
    assert checks["webhook_subscription"].status == "warn"


@pytest.mark.parametrize("env, kwargs, status", [
    ({}, {}, "skip"),
    ({**REAL, "WHATSAPP_PHONE_ID": "../x"}, {}, "skip"),
    (REAL, {"api_version": "latest"}, "fail"),
    (REAL, {"waba_id": "12/subscribed"}, "fail"),
])
def test_live_preflight_refuses_without_valid_inputs(env, kwargs, status):
    transport = httpx.MockTransport(lambda request: pytest.fail("no request expected"))
    (check,) = lab.live_preflight(env, transport=transport, **kwargs)
    assert check.status == status


# Payloads and signatures ----------------------------------------------------

def test_signed_payloads_match_meta_shapes():
    raw = lab.encode(lab.text_payload("வணக்கம்", phone="9191", message_id="wamid.x"))
    assert verify_signature(raw, lab.sign(raw, "s3cret"), "s3cret")
    assert not verify_signature(raw + b" ", lab.sign(raw, "s3cret"), "s3cret")
    assert adapter.parse_meta_payload(json.loads(raw)) == [{"phone": "9191", "text": "வணக்கம்"}]
    assert adapter.parse_meta_payload(lab.button_reply_payload("menu", phone="9191")) == [{"phone": "9191", "button_id": "menu"}]
    assert adapter.parse_meta_payload(lab.template_button_payload("brief", phone="9191")) == [{"phone": "9191", "button_id": "brief"}]
    assert adapter.parse_meta_payload(lab.status_payload()) == []
    value = lab.status_payload(("delivered",))["entry"][0]["changes"][0]["value"]
    assert value["statuses"][0]["status"] == "delivered" and "messages" not in value


def test_render_outbound_shapes():
    bodies = adapter.build_graph_messages([
        {"text": "Hello"},
        {"text": "Action", "buttons": [{"id": "done:1", "title": "Done"}]},
        {"text": "Choose", "list": {"title": "Menu", "rows": [{"id": "brief", "title": "Daily brief"}]}},
    ], "9191")
    text, button, listing = (lab.render_outbound(b) for b in bodies)
    assert text == "Hello"
    assert "[Done -> done:1]" in button
    assert "list 'Menu'" in listing and "[Daily brief -> brief]" in listing


def test_mock_graph_patch_is_scoped_and_restored():
    original = adapter.httpx
    recorder = lab.GraphRecorder()
    with lab.mock_graph(recorder):
        from types import SimpleNamespace
        adapter.send_via_graph([{"text": "hi"}], "9191", SimpleNamespace(whatsapp_token="t", whatsapp_phone_id="1"))
    assert adapter.httpx is original
    assert len(recorder.requests) == 1 and recorder.requests[0]["body"]["to"] == "9191"


# CLI ------------------------------------------------------------------------

def test_cli_preflight_requires_opt_in(monkeypatch, capsys):
    module = script()
    monkeypatch.setattr(module.lab, "live_preflight", lambda *a, **k: pytest.fail("must not call Graph without --live"))
    assert module.main(["preflight"]) == 2
    assert "--live" in capsys.readouterr().err


def test_cli_check_exit_codes(monkeypatch, capsys):
    module = script()
    # Independent of the machine date (v21.0 expires 2027-01-21).
    monkeypatch.setattr(lab, "version_check", lambda version, today: lab.Check("graph_api_version", "ok", version))
    for key in ("PUBLIC_DEMO", "HEAT_LOG_WRITES", "WHATSAPP_API_VERSION", *REAL):
        monkeypatch.delenv(key, raising=False)
    assert module.main(["check"]) == 1
    for key, value in REAL.items():
        monkeypatch.setenv(key, value)
    assert module.main(["check"]) == 0
    out = capsys.readouterr().out
    assert all(value not in out for value in REAL.values())


def test_cli_sign_matches_adapter(tmp_path, capsys):
    body = tmp_path / "body.json"
    body.write_bytes(b'{"entry":[]}')
    assert script().main(["sign", "--file", str(body), "--lab-secret"]) == 0
    header = capsys.readouterr().out.strip()
    assert verify_signature(body.read_bytes(), header, lab.LAB_APP_SECRET)


# In-process lab (builds one demo app) --------------------------------------

@pytest.fixture(scope="module")
def meta(tmp_path_factory):
    with lab.MetaLab(tmp_path_factory.mktemp("meta-lab"), demo_today="2026-11-02") as session:
        yield session


def test_lab_never_uses_environment_credentials(meta):
    assert meta.settings.whatsapp_token == lab.LAB_TOKEN
    assert meta.settings.whatsapp_app_secret == lab.LAB_APP_SECRET
    assert meta.settings.public_demo is False and meta.settings.heat_log_writes is False
    assert isinstance(adapter.httpx, lab._HttpxProxy)


def test_all_scenarios_pass(meta):
    checks = lab.run_scenarios(meta)
    assert [c.name for c in checks] == list(lab.SCENARIOS)
    assert not [c for c in checks if c.failed], lab.format_checks(checks)
    # Settings toggled by scenarios are restored.
    assert meta.settings.public_demo is False and meta.settings.whatsapp_app_secret == lab.LAB_APP_SECRET
    assert meta.recorder.mode == "ok"


def test_every_outbound_request_stayed_on_the_mock(meta):
    meta.send_text("help")
    assert meta.recorder.requests
    assert all(r["url"].startswith("https://graph.facebook.com/v21.0/" + lab.LAB_PHONE_ID + "/messages") for r in meta.recorder.requests)
    assert all(r["authorization"] == "Bearer " + lab.LAB_TOKEN for r in meta.recorder.requests)


def test_retry_scenario_runs_alone(meta):
    (check,) = lab.run_scenarios(meta, ["retry_duplicate"])
    assert check.status == "ok", check.detail


def test_interactive_session_drives_the_lab(meta, capsys):
    commands = io.StringIO("help\n/button menu\n/receipt delivered read\n/unsigned hi\n/graph timeout\nhelp\n/graph ok\n/bogus\n/quit\nnot sent\n")
    assert script().interactive(meta, stdin=commands) == 0
    out = capsys.readouterr().out
    assert out.count("<- webhook 200") == 4
    assert "<- webhook 401" in out
    assert "bot> " in out and "ReadTimeout" in out
    assert "unknown or incomplete command" in out
    assert meta.recorder.mode == "ok"


def test_lab_rejects_unknown_graph_mode(tmp_path):
    with pytest.raises(ValueError):
        lab.MetaLab(tmp_path, graph_mode="live")
