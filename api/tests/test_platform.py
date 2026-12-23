"""WP-P3 platform: frozen clock, server-issued sessions, session-local heat-log
previews, plan identity/expiry/approval, public-host hardening, gated boot fit,
live furnace state and the bot data contracts."""
import copy
import hashlib
import hmac
import json
from types import SimpleNamespace
import pandas as pd
import pytest

DEMO_AT = "2026-11-28T20:05:00+05:30"
AT = pd.Timestamp(DEMO_AT)
HEADER = "X-UrjaLens-Session"


def ok(response):
    assert response.status_code == 200, response.text[:1000]
    value = response.json()
    json.dumps(value, allow_nan=False)
    return value


def session(client):
    data = ok(client.post("/api/demo/session"))
    return {HEADER: data["token"]}, data["session_id"]


@pytest.fixture(scope="module")
def public(tmp_path_factory):
    """The public demo as deployed: DEMO_AT pinned, PUBLIC_DEMO=1.

    HEAT_LOG_WRITES=1 and an ingest key are set too, to prove PUBLIC_DEMO wins.
    """
    from fastapi.testclient import TestClient
    from urjalens_api.main import create_app
    from urjalens_api.settings import Settings
    directory = tmp_path_factory.mktemp("public-demo")
    settings = Settings(db_path=str(directory / "demo.db"), demo_at=DEMO_AT, demo_today=None, public_demo=True, heat_log_writes=True,
                        session_secret="test-secret", ingest_api_key="key", whatsapp_verify_token="verify", whatsapp_app_secret="secret",
                        whatsapp_token="", whatsapp_phone_id="", log_level="WARNING")
    with TestClient(create_app(settings)) as c:
        yield c


# ------------------------------------------------------------ 1. frozen clock

def test_frozen_clock_is_the_default_now_everywhere(public):
    health = ok(public.get("/api/health"))
    assert health["clock"] == {"mode": "frozen", "at": AT.isoformat(), "demo_at": AT.isoformat(), "demo_today": "2026-11-28"}
    assert health["now"] == AT.isoformat() and health["public_demo"] is True and health["heat_log_mode"] == "preview"
    revision = health["data_revision"]
    assert revision.startswith("r") and len(revision) == 16
    assert ok(public.get("/api/health"))["data_revision"] == revision
    assert ok(public.get("/api/overview"))["now"] == AT.isoformat()
    passport = ok(public.get("/api/carbon/passport"))
    assert passport["at"] == AT.isoformat() and passport["data_revision"] == revision
    assert pd.Timestamp(passport["period_end"]) <= AT
    pdf = public.get("/api/carbon/passport.pdf")
    assert pdf.status_code == 200 and pdf.headers["x-urjalens-at"] == AT.isoformat() and pdf.headers["x-urjalens-revision"] == revision
    plan = ok(public.get("/api/schedule/tomorrow"))
    assert plan["data_revision"] == revision and plan["day"] == "2026-11-30" and plan["rolled_from"] == "2026-11-29"
    h, _ = session(public)
    reply = ok(public.post("/api/whatsapp/simulate", json={"phone": "clock", "text": "help", "lang": "en"}, headers=h))
    assert all(m["ts"] == AT.isoformat() for m in reply["replies"])
    assert all(pd.Timestamp(p["ts"]) < AT for p in ok(public.get("/api/timeseries", params={"end": "2026-11-28T23:59:00+05:30"}))["points"])


def test_explicit_at_may_go_earlier_never_later(public):
    earlier = ok(public.get("/api/health", params={"at": "2026-11-28T19:44:00+05:30"}))
    assert earlier["now"] == "2026-11-28T19:44:00+05:30" and earlier["clock"]["mode"] == "frozen"
    later = public.get("/api/health", params={"at": "2026-11-28T20:06:00+05:30"})
    assert later.status_code == 422 and "DEMO_AT" in later.text
    assert public.get("/api/carbon/passport.pdf", params={"at": "2026-11-28T23:00:00+05:30"}).status_code == 422


def test_date_and_live_modes(client):
    clock = ok(client.get("/api/health"))["clock"]
    assert clock["mode"] == "date" and clock["demo_today"] == "2026-11-02" and clock["demo_at"] is None
    from urjalens_api.demo import parse_demo_at
    assert parse_demo_at("2026-11-28T14:35:30Z") == pd.Timestamp("2026-11-28T20:05:00+05:30")
    with pytest.raises(ValueError):
        parse_demo_at("2026-11-28T20:05:00")


def test_frozen_clock_skips_rollover(public, monkeypatch):
    import asyncio
    import urjalens_api.main as main

    class Stop(Exception):
        pass
    calls = []

    async def fast_sleep(_):
        calls.append(1)
        if len(calls) > 3:
            raise Stop

    async def no_rebuild(*args):
        raise AssertionError("a frozen clock must not rebuild")
    monkeypatch.setattr(main, "asyncio", SimpleNamespace(sleep=fast_sleep, to_thread=asyncio.to_thread))
    monkeypatch.setattr(main, "rebuild_for_date", no_rebuild)
    monkeypatch.setattr(public.app.state.demo.store, "append_readings", lambda rows: pytest.fail("a frozen clock must not replay readings"))
    with pytest.raises(Stop):
        public.portal.call(main.rollover, public.app)
    assert len(calls) == 4 and public.app.state.demo.today.isoformat() == "2026-11-28"


# ------------------------------------------------------------ 2. sessions

def test_session_issue_verify_and_401_contract(public):
    from urjalens_api.routes.common import TOKEN_RE, verify_token
    from urjalens_api.settings import Settings
    data = ok(public.post("/api/demo/session"))
    assert data["header"] == HEADER and TOKEN_RE.fullmatch(data["token"]) and data["token"].startswith(data["session_id"] + ".")
    assert data["clock"]["at"] == AT.isoformat() and data["heat_log_mode"] == "preview"
    settings = public.app.state.settings
    assert verify_token(settings, data["token"]) == data["session_id"]
    assert verify_token(Settings(session_secret="other"), data["token"]) is None
    assert ok(public.post("/api/demo/session"))["session_id"] != data["session_id"]
    finding = ok(public.get("/api/actions"))["actions"][0]
    missing = public.post("/api/actions/" + finding["id"], json={"status": "done"})
    assert missing.status_code == 401 and missing.json()["error"] == "session_required" and missing.json()["header"] == HEADER
    forged = public.post("/api/actions/" + finding["id"], json={"status": "done"}, headers={HEADER: data["session_id"] + "." + "0" * 32})
    assert forged.status_code == 401 and forged.json()["error"] == "invalid_session"
    for path, body in (("/api/whatsapp/simulate", {"phone": "x", "text": "help"}), ("/api/demo/reset", None), ("/api/schedule/approve", {"plan_id": "abc"})):
        assert public.post(path, json=body).status_code == 401
    # Reads stay open; the anonymous view is read-only and never written.
    assert public.get("/api/actions").status_code == 200
    h = {HEADER: data["token"]}
    ok(public.post("/api/actions/" + finding["id"], json={"status": "done"}, headers=h))
    assert {f["id"] for f in ok(public.get("/api/actions", params={"status": "done"}, headers=h))["actions"]} >= {finding["id"]}
    assert not public.app.state.demo.store.action_states("demo-public")
    # Reset is bound to the caller's session.
    assert ok(public.post("/api/demo/reset", headers=h)) == {"status": "ok", "session": data["session_id"]}
    assert not public.app.state.demo.store.action_states(data["session_id"])


# ------------------------------------------------------------ 3. session-local heat log

def _shared_outputs(client, headers=None):
    return [ok(client.get(path, params=params, headers=headers)) for path, params in
            (("/api/heats", {"start": "2026-11-28T00:00:00+05:30"}), ("/api/carbon/passport", None), ("/api/mv", None),
             ("/api/carbon/passport", {"product": "grey_fitting"}))]


def test_public_heat_log_is_a_session_preview(public):
    from urjalens_api import services
    from urjalens_api.bot_data import DemoBotData, PREVIEW_MESSAGE
    s = public.app.state.demo
    (a, sid_a), (b, sid_b) = session(public), session(public)
    before_log = s.dataset.heat_log.copy()
    before_table = s.store.read_table("heat_log")
    before_revision = s.revision
    before_b, before_anon = _shared_outputs(public, b), _shared_outputs(public)
    today = services.visible_heats(s, AT)
    today = today.loc[today.start >= AT.normalize()]
    number = services.heat_number(today.loc[today.heat_no.notna()].sort_values("end").iloc[-1].heat_no)
    # The heat log_heat picks: the latest completed heat that is unmatched or has this number.
    last = today.loc[today.heat_no.isna() | (today.heat_no.map(services.heat_number) == number)].sort_values("end").iloc[-1]
    text = f"H {number} SG 1420"
    replies = ok(public.post("/api/whatsapp/simulate", json={"phone": sid_a, "text": text, "lang": "en"}, headers=a))["replies"]
    assert replies and replies[0]["text"]
    receipt = DemoBotData(s, AT, sid_a).log_heat(number, "SG500-7", 1.42)
    assert receipt["ok"] and receipt["heat_id"] == last.heat_id
    assert receipt["saved_to_plant_log"] is False and receipt["preview"] is True and receipt["message"] == PREVIEW_MESSAGE
    assert receipt["sec_kwh_per_t"] == pytest.approx(last.kwh / 1.42)
    # The shared dataset, heat log, store and revision are untouched.
    pd.testing.assert_frame_equal(s.dataset.heat_log, before_log)
    pd.testing.assert_frame_equal(s.store.read_table("heat_log"), before_table)
    assert s.revision == before_revision and s.store.get_meta("operator_log_key") is None
    assert _shared_outputs(public, b) == before_b and _shared_outputs(public) == before_anon
    # The session's own later replies see its edit; another session's do not.
    mine = DemoBotData(s, AT, sid_a)._preview_heats(AT).set_index("heat_id")
    theirs = DemoBotData(s, AT, sid_b)._preview_heats(AT).set_index("heat_id")
    assert mine.at[last.heat_id, "tonnes"] == 1.42 and mine.at[last.heat_id, "grade"] == "SG500-7"
    assert theirs.at[last.heat_id, "tonnes"] == last.tonnes or (pd.isna(theirs.at[last.heat_id, "tonnes"]) and pd.isna(last.tonnes))
    # Re-logging the same number replaces the preview entry; reset clears them.
    again = DemoBotData(s, AT, sid_a).log_heat(number, "SG500-7", 1.3)
    assert again["heat_id"] == last.heat_id and len(DemoBotData(s, AT, sid_a)._overlay()) == 1
    ok(public.post("/api/demo/reset", headers=a))
    assert DemoBotData(s, AT, sid_a)._overlay() == []
    invalid = DemoBotData(s, AT, sid_b).log_heat(number, "XX", 1.4)
    assert invalid["ok"] is False and invalid["saved_to_plant_log"] is False and invalid["preview"] is True


def test_operator_mode_flag_requires_writes_and_not_public():
    from urjalens_api.settings import Settings
    assert Settings(heat_log_writes=True, public_demo=False).heat_log_commits
    assert not Settings(heat_log_writes=True, public_demo=True).heat_log_commits
    assert not Settings(heat_log_writes=False, public_demo=False).heat_log_commits


def test_default_mode_previews_in_the_date_clock_app(client):
    from urjalens_api.bot_data import DemoBotData
    from urjalens_api import services
    s = client.app.state.demo
    at = pd.Timestamp("2026-11-02T14:30:00+05:30")
    before = s.dataset.heat_log.copy()
    today = services.visible_heats(s, at)
    heat = today.loc[(today.start >= at.normalize()) & today.heat_no.notna()].iloc[-1]
    receipt = DemoBotData(s, at, "demo-" + "c" * 24).log_heat(services.heat_number(heat.heat_no), heat.grade, 1.44)
    assert receipt["ok"] and receipt["preview"] is True and receipt["saved_to_plant_log"] is False
    pd.testing.assert_frame_equal(s.dataset.heat_log, before)
    s.store.reset_session("demo-" + "c" * 24)


# ------------------------------------------------------------ 4. plan identity and expiry

def test_plan_approval_is_exact_idempotent_and_scoped(public):
    from urjalens_api import services
    s = public.app.state.demo
    (a, sid_a), (b, _) = session(public), session(public)
    plan = ok(public.get("/api/schedule/tomorrow"))
    assert pd.Timestamp(plan["expires_at"]) == min(pd.Timestamp(x) for x in plan["result"]["starts"])
    first = ok(public.post("/api/schedule/approve", json={"plan_id": plan["plan_id"], "approved_by": "Ravi"}, headers=a))
    assert first["status"] == "approved" and first["day"] == "2026-11-30" and first["approved_at"] == AT.isoformat()
    second = ok(public.post("/api/schedule/approve", json={"plan_id": plan["plan_id"]}, headers=a))
    assert second["status"] == "already_approved" and second["approved_at"] == first["approved_at"]
    # Another session approves independently.
    assert ok(public.post("/api/schedule/approve", json={"plan_id": plan["plan_id"]}, headers=b))["status"] == "approved"
    unknown = public.post("/api/schedule/approve", json={"plan_id": "0123456789abcdef"}, headers=a)
    assert unknown.status_code == 404 and unknown.json()["reason"] == "unknown"
    # Expired: today's plan started this morning (dispatch clock = DEMO_AT).
    today = ok(public.get("/api/overview"))["schedule"]
    assert today["day"] == "2026-11-28"
    expired = public.post("/api/schedule/approve", json={"plan_id": today["plan_id"]}, headers=a)
    assert expired.status_code == 409 and expired.json()["reason"] == "expired"
    # Session scope: a custom plan solved with A's token is invisible to B and to anonymous callers.
    custom = ok(public.post("/api/schedule/optimise", json={"n_heats": 10}, headers=a))
    assert custom["plan_id"] != plan["plan_id"] and custom["custom"] is True
    assert public.post("/api/schedule/approve", json={"plan_id": custom["plan_id"]}, headers=b).status_code == 404
    assert services.get_plan(s, custom["plan_id"], None, AT)["reason"] == "unknown"
    assert ok(public.post("/api/schedule/approve", json={"plan_id": custom["plan_id"]}, headers=a))["replaces"] == plan["plan_id"]
    assert s.store.plan_approval(sid_a, "2026-11-30")["plan_id"] == custom["plan_id"]
    # The bot sees the same states through BotData.
    from urjalens_api.bot_data import DemoBotData
    data = DemoBotData(s, AT, sid_a)
    assert data.tomorrow_plan(custom["plan_id"])["plan_id"] == custom["plan_id"]
    assert data.approve_plan(custom["plan_id"])["status"] == "already_approved"
    assert data.tomorrow_plan(today["plan_id"])["reason"] == "expired"
    ok(public.post("/api/demo/reset", headers=a))
    assert s.store.plan_approval(sid_a, "2026-11-30") is None
    assert services.get_plan(s, custom["plan_id"], sid_a, AT)["reason"] == "unknown"


def test_stale_and_superseded_plans_fail(public):
    from urjalens_api import services
    s = public.app.state.demo
    h, sid = session(public)
    plan = ok(public.get("/api/schedule/tomorrow"))
    original = s.revision
    try:
        s.revision = "rchanged0000000"
        s.cache.clear()
        stale = public.post("/api/schedule/approve", json={"plan_id": plan["plan_id"]}, headers=h)
        assert stale.status_code == 409 and stale.json()["reason"] == "stale"
        # A re-solve on the new revision gives a new id for the same inputs.
        fresh = ok(public.get("/api/schedule/tomorrow"))
        assert fresh["plan_id"] != plan["plan_id"] and fresh["result"]["starts"] == plan["result"]["starts"]
    finally:
        s.revision = original
        s.cache.clear()
    # Serving the original plan again makes it current again.
    assert ok(public.get("/api/schedule/tomorrow"))["plan_id"] == plan["plan_id"]
    assert services.get_plan(s, plan["plan_id"], None, AT)["plan_id"] == plan["plan_id"]
    # Same scope, day and inputs: the plan computed at the later clock is current, and a
    # replay at an earlier clock never supersedes it.
    early, late = "2026-11-28T12:00:00+05:30", "2026-11-28T20:00:00+05:30"
    s.store.save_plan(sid, "aaaa", "2026-11-30", s.revision, "k", "2026-11-30T06:00:00+05:30", {"plan_id": "aaaa"}, computed_at=early)
    s.store.save_plan(sid, "bbbb", "2026-11-30", s.revision, "k", "2026-11-30T06:00:00+05:30", {"plan_id": "bbbb"}, computed_at=late)
    s.store.save_plan(sid, "cccc", "2026-11-30", s.revision, "k", "2026-11-30T06:00:00+05:30", {"plan_id": "cccc"}, computed_at=early)
    superseded = services.get_plan(s, "aaaa", sid, AT)
    assert superseded["reason"] == "superseded" and superseded["superseded_by"] == "bbbb"
    assert services.get_plan(s, "cccc", sid, AT)["reason"] == "superseded"
    assert public.post("/api/schedule/approve", json={"plan_id": "aaaa"}, headers=h).json()["reason"] == "superseded"
    assert services.get_plan(s, "bbbb", sid, AT) == {"plan_id": "bbbb"}
    s.store.reset_session(sid)


def test_plan_id_covers_inputs_and_replays_do_not_interfere(public):
    from urjalens_api import services
    plan = ok(public.get("/api/schedule/tomorrow"))
    again = ok(public.get("/api/schedule/tomorrow"))
    assert plan["plan_id"] == again["plan_id"] and len(plan["plan_id"]) == 16
    token = ok(public.post("/api/demo/session"))
    cheaper_peak = ok(public.post("/api/schedule/optimise", json={"peak_multiplier": 1.1}, headers={token["header"]: token["token"]}))
    assert cheaper_peak["plan_id"] != plan["plan_id"]
    # Another visitor replaying an earlier instant does not supersede the current plan.
    replay = ok(public.get("/api/schedule/tomorrow", params={"at": "2026-11-28T12:00:00+05:30"}))
    assert replay["day"] == plan["day"]
    assert services.get_plan(public.app.state.demo, plan["plan_id"], None, AT)["plan_id"] == plan["plan_id"]


# ------------------------------------------------------------ 5. public host hardening

def test_public_demo_disables_ingest_and_webhook(public):
    body = {"gateway_id": "g", "readings": [{"ts": "2026-11-28T20:00:00+05:30", "office": 1}]}
    for headers in ({}, {"X-Api-Key": "key"}):
        response = public.post("/api/ingest", json=body, headers=headers)
        assert response.status_code == 403 and response.json() == {"detail": "Ingest is disabled on the public demo"}
    raw = b'{"entry":[]}'
    signature = "sha256=" + hmac.new(b"secret", raw, hashlib.sha256).hexdigest()
    post = public.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": signature})
    assert post.status_code == 403 and "disabled on the public demo" in post.json()["detail"]
    get = public.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "verify", "hub.challenge": "1"})
    assert get.status_code == 403


def test_liveness_does_not_wait_for_the_request_lock(public):
    lock = public.app.state.request_lock
    public.portal.call(lock.acquire)
    try:
        assert ok(public.get("/api/health/live")) == {"status": "ok"}
    finally:
        public.portal.call(lock.release)


def test_request_body_limits(public, client):
    big = "x" * (3 * 1024 * 1024)
    h, _ = session(public)
    response = public.post("/api/whatsapp/simulate", content=json.dumps({"phone": "p", "text": big}), headers={**h, "Content-Type": "application/json"})
    assert response.status_code == 413 and response.json()["error"] == "payload_too_large"
    settings = client.app.state.settings
    settings.whatsapp_app_secret = "test-secret"
    try:
        raw = json.dumps({"entry": [], "pad": "y" * 200_000}).encode()
        signature = "sha256=" + hmac.new(b"test-secret", raw, hashlib.sha256).hexdigest()
        assert client.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": signature}).status_code == 413
    finally:
        settings.whatsapp_app_secret = ""


def test_webhook_message_stays_retryable_until_dispatch_succeeds(client, monkeypatch):
    from urjalens_api.routes import whatsapp
    store = client.app.state.demo.store
    payload = {"entry": [{"changes": [{"value": {"messages": [{"id": "wamid.retry-1", "from": "retry-phone", "type": "text", "text": {"body": "help"}}]}}]}]}
    raw = json.dumps(payload).encode()
    headers = {"X-Hub-Signature-256": "sha256=" + hmac.new(b"test-secret", raw, hashlib.sha256).hexdigest(), "Content-Type": "application/json"}
    real = whatsapp.conversation
    calls = []

    def flaky(*args):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("bot crashed")
        return real(*args)
    monkeypatch.setattr(whatsapp, "conversation", flaky)
    settings = client.app.state.settings
    settings.whatsapp_app_secret = "test-secret"
    try:
        assert ok(client.post("/api/whatsapp/webhook", content=raw, headers=headers))["duplicates"] == 0
        assert store.message_status("wamid.retry-1") is None          # released: Meta's retry is processed
        assert ok(client.post("/api/whatsapp/webhook", content=raw, headers=headers))["duplicates"] == 0
        assert store.message_status("wamid.retry-1") == "done"
        assert ok(client.post("/api/whatsapp/webhook", content=raw, headers=headers))["duplicates"] == 1
    finally:
        settings.whatsapp_app_secret = ""
    assert len(calls) == 2
    assert [m["direction"] for m in reversed(store.messages("whatsapp|retry-phone"))][-2:] == ["in", "out"]


def test_rebuild_closes_the_retired_snapshot(client, monkeypatch, tmp_path):
    import urjalens_api.main as main
    from urjalens.store import Store
    real = client.app.state.demo
    closed = []
    old = SimpleNamespace(settings=real.settings, store=Store(tmp_path / "old.db"), close=lambda: closed.append(True))
    new = SimpleNamespace(settings=real.settings, store=Store(tmp_path / "new.db"))
    monkeypatch.setattr(main, "DemoState", lambda settings, current: new)
    client.app.state.demo = old
    try:
        client.portal.call(main.rebuild_for_date, client.app, pd.Timestamp("2026-11-03").date())
        assert client.app.state.demo is new and closed == [True]
    finally:
        client.app.state.demo = real
        old.store.close()
        new.store.close()


def test_cache_files_are_capped(tmp_path):
    import os
    import time
    from urjalens_api.demo import DemoState
    db = tmp_path / "demo.db"
    files = []
    for i in range(4):
        f = tmp_path / f"demo.db.{i:016x}.cache"
        f.write_bytes(b"x")
        os.utime(f, (time.time() - 100 + i, time.time() - 100 + i))
        files.append(f)
    (tmp_path / "other.db.0.cache").write_bytes(b"x")
    DemoState._cap_cache_files(db, files[0])
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted([files[0].name, files[3].name, "other.db.0.cache"])


def test_port_data_dir_and_dockerfile(monkeypatch):
    from pathlib import Path
    from urjalens_api.settings import Settings
    monkeypatch.setenv("PORT", "8080")
    monkeypatch.delenv("DB_PATH", raising=False)
    monkeypatch.setenv("DATA_DIR", "/srv/urjalens")
    settings = Settings()
    assert settings.port == 8080 and Path(settings.db_path) == Path("/srv/urjalens/urjalens_demo.db")
    monkeypatch.setenv("DB_PATH", "/tmp/x.db")
    assert Settings().db_path == "/tmp/x.db"
    dockerfile = (Path(__file__).resolve().parents[2] / "Dockerfile").read_text()
    assert "${PORT:-7860}" in dockerfile and "urjalens_api.demo" in dockerfile and "/api/health/live" in dockerfile


# ------------------------------------------------------------ 6. gated boot fit

def test_boot_uses_the_route_gated_fit(public):
    from dataclasses import asdict
    from urjalens_api.demo import gated_mv_fit
    s = public.app.state.demo
    route = ok(public.get("/api/mv"))
    assert s.mv_status == route["status"] == "ok"
    assert asdict(s.model)["coef"] == pytest.approx(route["model"]["coef"])
    assert s.verified["avoided_kwh"] == pytest.approx(route["verified"]["avoided_kwh"])
    tiny = gated_mv_fit(s.daily.loc[s.daily.date < s.today].head(3))
    assert tiny["status"] == "insufficient_data" and tiny["model"] is None and tiny["reason"]
    broken = s.daily.loc[s.daily.date < s.today].copy()
    broken["coverage"] = 0.5
    result = gated_mv_fit(broken)
    assert result["status"] == "insufficient_data" and len(result["excluded"]) == len(broken)


# ------------------------------------------------------------ 7. live furnace state

def _live(public, at):
    from urjalens_api.bot_data import DemoBotData
    return DemoBotData(public.app.state.demo, pd.Timestamp(at), "demo-" + "d" * 24).live_status()


def test_live_status_359_kw_is_a_melt_pause_not_holding(public):
    # The twin follows the 5-minute plan since WP-E3, so the 19:43 / 359 kW minute
    # moved. Use the evening's latest melt-pause minute: power between the hold band
    # and melting, right after a melting minute.
    s = public.app.state.demo
    cfg = s.cfg
    trace = s.dataset.readings.furnace.loc["2026-11-28T17:00:00+05:30":"2026-11-28T20:04:00+05:30"]
    melt, hold_top = 0.8 * cfg.twin.melt_kw_range[0], 1.15 * cfg.twin.hold_kw_range[1]
    pauses = trace[(trace > hold_top) & (trace < melt) & (trace.shift(1) >= melt)]
    assert len(pauses)
    minute, kw = pauses.index[-1], float(pauses.iloc[-1])
    at = (minute + pd.Timedelta(minutes=1)).isoformat()
    live = _live(public, at)
    assert live["ts"] == minute.isoformat() and live["furnace_kw"] == pytest.approx(kw)
    assert live["furnace_state"] == "melting" and live["furnace_phase"] == "melt_pause"
    h, sid = session(public)
    reply = ok(public.post("/api/whatsapp/simulate", params={"at": at}, json={"phone": sid, "text": "status", "lang": "en"}, headers=h))
    text = reply["replies"][0]["text"]
    assert "Melting" in text and "Holding" not in text


def test_live_status_phases_across_one_heat(public):
    s = public.app.state.demo
    cfg = s.cfg
    heat = s.heats.loc[s.heats.heat_id == "20261128-11"].iloc[0]
    furnace = s.dataset.readings.furnace
    # Ramp: the first minute of the heat between the hold band and melting power.
    ramp = [t for t in furnace.loc[heat.start - pd.Timedelta(minutes=2): heat.start + pd.Timedelta(minutes=4)].index
            if 1.15 * cfg.twin.hold_kw_range[1] < furnace[t] < 0.8 * cfg.twin.melt_kw_range[0]]
    assert ramp
    assert _live(public, ramp[0] + pd.Timedelta(minutes=1))["furnace_phase"] == "ramping"
    melt = heat.start + (heat.melt_end - heat.start) / 2
    melt = furnace.loc[melt: heat.melt_end].loc[lambda v: v >= 0.8 * cfg.twin.melt_kw_range[0]].index[0]
    assert _live(public, melt + pd.Timedelta(minutes=1))["furnace_state"] == "melting"
    hold = furnace.loc[heat.melt_end + pd.Timedelta(minutes=1): heat.end].loc[lambda v: v.between(*cfg.twin.hold_kw_range)].index[0]
    assert _live(public, hold + pd.Timedelta(minutes=1))["furnace_state"] == "holding"
    tap = furnace.loc[heat.end: heat.end + pd.Timedelta(minutes=4)].loc[lambda v: v < 40].index[-1]
    assert _live(public, tap + pd.Timedelta(minutes=1))["furnace_state"] == "tapping"
    night = furnace.loc["2026-11-28T02:00:00+05:30":"2026-11-28T04:00:00+05:30"].dropna().index[0]
    assert _live(public, night + pd.Timedelta(minutes=1))["furnace_state"] == "idle"


def test_classifier_on_synthetic_traces(public):
    from urjalens_api.bot_data import classify_furnace
    cfg = public.app.state.demo.cfg
    index = pd.date_range("2026-11-28T10:00:00+05:30", periods=40, freq="1min")

    def state(values):
        series = pd.Series([0.0] * (40 - len(values)) + list(values), index=index)
        return classify_furnace(series, cfg)[:2]
    assert state([0, 0, 359]) == ("melting", "ramping")
    assert state([1150, 1148, 359]) == ("melting", "melt_pause")
    assert state([1150, 1150, 120, 100]) == ("holding", "holding")
    assert state([1150, 120, 100, 0, 0]) == ("tapping", "tapping")
    assert state([1150, 120, 0, 0, 0, 0, 0, 95]) == ("idle", "standby")
    assert state([95]) == ("idle", "standby")
    assert state([0]) == ("idle", "idle")
    gap = pd.Series([1150.0] * 36 + [float("nan")] * 4, index=index)
    assert classify_furnace(gap, cfg)[:2] == ("unknown", "unknown")


# ------------------------------------------------------------ 8. bot data contracts

def test_bill_bands_tax_flag_and_sparse_months(public):
    from urjalens_api.bot_data import DemoBotData
    data = DemoBotData(public.app.state.demo, AT, "demo-" + "e" * 24)
    bill = data.bill()
    # Status from tariff.monthly_bill: "ok" only with every minute present.
    assert bill["status"] == ("ok" if bill["coverage"] >= 1 else "partial") and bill["electricity_tax_included"] is False
    assert bill["coverage_detail"]["valid_samples"] == bill["observed_minutes"]
    assert bill["month"] == "2026-11" and bill["total_rs"] > 0
    assert set(bill["kwh_by_band"]) == {"peak", "normal", "night"}
    assert sum(bill["kwh_by_band"].values()) == pytest.approx(bill["kwh"], rel=1e-9)
    assert bill["band_multipliers"] == {"night": 0.95, "normal": 1.0, "peak": 1.25}
    assert bill["observed_minutes"] <= bill["expected_minutes"] and 0.5 < bill["coverage"] <= 1
    assert {"month", "days", "kwh", "kvah", "md_kva", "billable_kva", "floor_kva", "pf", "energy_rs", "demand_rs", "pf_penalty_rs", "total_rs", "tariff_name"} <= bill.keys()
    future = data.bill("2026-12")
    assert future["status"] == "no_observations" and future["total_rs"] is None and future["days"] == 0
    assert future["kwh_by_band"] == {"peak": None, "normal": None, "night": None}
    before_data = data.bill("2026-01")
    assert before_data["status"] == "no_observations" and before_data["demand_rs"] is None


def test_brief_targets_and_receipt_contract(public):
    from urjalens_api.bot_data import DemoBotData
    data = DemoBotData(public.app.state.demo, AT, "demo-" + "f" * 24)
    brief = data.daily_brief()
    assert brief["furnace_targets_kwh_per_t"] == {"FG260": 600.0, "SG500-7": 625.0}
    assert brief["date"] == "2026-11-27" and 500 < brief["furnace_kwh_per_t_liquid"] < 800
    assert {"date", "heats", "liquid_t", "sec_kwh_per_t_good", "baseline_sec", "target_sec", "wasted_rs", "top_actions"} <= brief.keys()


def test_approval_state_shows_a_bot_approval_to_the_scheduler(public):
    """GET /schedule/approval reports an approval made on the supervisor's phone."""
    h, sid = session(public)
    custom = ok(public.post("/api/schedule/optimise", json={"n_heats": 11}, headers=h))
    pid = custom["plan_id"]
    before = ok(public.get("/api/schedule/approval", params={"plan_id": pid}, headers=h))
    assert before["approved"] is False and before["status"] == "not_approved" and before["day"] == custom["day"]
    replies = ok(public.post("/api/whatsapp/simulate", json={"phone": sid, "lang": "en", "button_id": f"plan:{pid}"}, headers=h))["replies"]
    assert any(b["id"] == f"approve:{pid}" for m in replies for b in m.get("buttons", []))
    ok(public.post("/api/whatsapp/simulate", json={"phone": sid, "lang": "en", "button_id": f"approve:{pid}"}, headers=h))
    after = ok(public.get("/api/schedule/approval", params={"plan_id": pid}, headers=h))
    assert after["approved"] is True and after["approved_by"] == sid and after["approved_at"] == AT.isoformat()
    # Other sessions and the anonymous view do not see this session's custom plan or approval.
    other, _ = session(public)
    assert ok(public.get("/api/schedule/approval", params={"plan_id": pid}, headers=other))["status"] == "unknown_plan"
    assert public.get("/api/schedule/approval", params={"plan_id": "not-a-plan"}, headers=h).status_code == 422


def test_bot_brief_baseline_equals_overview_baseline(public):
    """One baseline everywhere: the bot's daily brief and the Overview tile."""
    from urjalens_api.bot_data import DemoBotData
    overview = ok(public.get("/api/overview"))
    brief = DemoBotData(public.app.state.demo, AT).daily_brief()
    assert brief["baseline_sec"] == pytest.approx(overview["lead_heat"]["baseline_site_sec_kwh_per_t_good"])
    sec_tile = next(k for k in overview["kpis"] if k["id"] == "sec")
    assert f"{brief['baseline_sec']:,.0f}" in sec_tile["context"]


def test_source_hash_ignores_crlf_line_endings(tmp_path):
    """Finding 10: Windows CRLF checkouts and Linux LF archives produce identical source hashes."""
    from hashlib import sha256
    from urjalens_api import demo as demo_module
    lf_dir = tmp_path / "lf"
    crlf_dir = tmp_path / "crlf"
    lf_dir.mkdir()
    crlf_dir.mkdir()
    for name in demo_module._ENGINE_MODULES:
        raw = (demo_module._ENGINE_DIR / f"{name}.py").read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        (lf_dir / f"{name}.py").write_bytes(raw)
        (crlf_dir / f"{name}.py").write_bytes(raw.replace(b"\n", b"\r\n"))
    lf_hash = sha256(b"".join(demo_module._normalised_bytes(lf_dir / f"{n}.py") for n in demo_module._ENGINE_MODULES)).hexdigest()
    crlf_hash = sha256(b"".join(demo_module._normalised_bytes(crlf_dir / f"{n}.py") for n in demo_module._ENGINE_MODULES)).hexdigest()
    assert lf_hash == crlf_hash


def test_unreconciled_split_heat_has_no_carbon_figure_anywhere(public):
    """9 Nov: M&V asks to check 20261109-08, so the worksheet must not price it."""
    from urjalens import carbon
    from urjalens_api import services
    split = "20261109-08"
    s = public.app.state.demo
    asked = {h["heat_id"] for d in ok(public.get("/api/mv"))["uncounted_days"] for h in d.get("suspect_heats") or []}
    for product, grade in (("grey_fitting", "FG260"), ("sg_fitting", "SG500-7")):
        page = ok(public.get("/api/carbon/passport", params={"product": product}))
        cov = page["coverage"]
        _, selected, lo, hi = services.passport_object(s, AT, "last_30d", product)
        every = carbon.heat_allocation(selected, services.readings(s, hi, lo), s.cfg)
        kept = every.loc[(every.grade == grade) & (every.heat_id != split)]
        # Every other heat keeps the figure it had with the split heat still in the allocation.
        assert {h["heat_id"]: h["t_co2_per_t_good"] for h in page["heats"]} == pytest.approx(
            dict(zip(kept.heat_id, kept.t_co2_per_t_good)))
        assert page["total_t_co2_per_t"] == pytest.approx(kept.total_t.sum() / kept.good_t.sum())
        assert page["good_t"] == pytest.approx(kept.good_t.sum())
        assert sum(m["heats"] for m in page["monthly"]) == len(page["heats"]) == page["data_quality"]["heats_matched"]
        assert [x["heat_id"] for x in cov["excluded_heats"]] == [split] and split in asked
        x = cov["excluded_heats"][0]
        assert [n["heat_id"] for n in x["unweighed_neighbours"]] == ["20261109-07"]
        assert x["reason"] == f"Heat {split} is left out: the meter and the pour log disagree. Check 13:14 and 14:02 in the pour log."
        assert cov["furnace_kwh_matched"] + cov["furnace_kwh_unmatched"] == pytest.approx(cov["furnace_kwh"])
        assert cov["furnace_kwh_unreconciled"] == pytest.approx(x["kwh"])
        assert cov["tonnes_unreconciled"] == pytest.approx(x["tonnes"])
        assert cov["heats_matched"] + cov["heats_unreconciled"] == len(every)
        assert every.kwh_aux_alloc.sum() + cov["aux_kwh_unallocated"] == pytest.approx(cov["aux_kwh_total"])
        # The weekly trend leaves it out too.
        week = next(w for w in page["trend"] if w["week_start"] == "2026-11-09")
        in_week = kept.loc[pd.DatetimeIndex(kept.start).tz_convert(s.cfg.plant.timezone).strftime("%Y-%m-%d").isin(
            [f"2026-11-{d:02d}" for d in range(9, 16)])]
        assert week["heats"] == len(in_week)
        # The baseline months are clean: nothing is left out and nothing is said about it.
        clean = ok(public.get("/api/carbon/passport", params={"product": product, "period": "baseline"}))
        assert clean["coverage"]["excluded_heats"] == [] and clean["coverage"]["heats_unreconciled"] == 0
        assert not any("left out" in n for n in clean["notes"])


def test_nov9_split_heat_and_peak_question_at_frozen_clock(public):
    """Findings 3 and 6 at 2026-11-28T20:05:00+05:30."""
    import re
    mv = ok(public.get("/api/mv"))
    nov9 = next(u for u in mv["uncounted_days"] if u["date"] == "2026-11-09")
    assert nov9["needs_reconciliation"] is True and nov9["can_count_with_weights"] is False
    assert "13:14" in nov9["prompt"] and "14:02" in nov9["prompt"] and "counted twice" in nov9["prompt"]
    assert any("83 kWh/t" in r for r in nov9["reconciliation_reasons"]) and "pour log" in nov9["prompt"]
    assert "day count" not in nov9["prompt"] and "day counts" not in nov9["prompt"]
    heats_nov9 = ok(public.get("/api/heats", params={"start": "2026-11-09T00:00:00+05:30", "end": "2026-11-10T00:00:00+05:30"}))
    fg = next(g for g in heats_nov9["by_grade"] if g["grade"] == "FG260")
    assert fg["mean_sec_kwh_per_t"] > 500 and fg["heats"] == 9
    frag = next(h for h in heats_nov9["heats"] if h["heat_id"] == "20261109-08")
    assert "possible_split" in frag["flags"]

    # Finding 3: peak question omits exact times and per-heat rupee claims.
    actions_30d = ok(public.get("/api/actions", params={"window": "30d"}))
    peak = next(a for a in actions_30d["actions"] if a["detective"] == "peak_melting")
    assert peak["kind"] == "question" and peak["rs_per_month"] == 0 and peak["to_confirm_rs"] > 0
    assert not re.search(r"\b\d{2}:\d{2}\b", peak["body"])
    assert "Simplified whole-day plan" in peak["body"] and "move_to" not in peak["params"]

    # Finding 5: frozen sample mix and production-only %, credited rupees unchanged at Rs 1,44,361.
    money = mv["money"]
    assert round(money["measured_rs"]) == 144361
    assert money["sample_mix"]["retained_production_days"] == 12
    assert money["sample_mix"]["total_production_days"] == 25
    assert money["sample_mix"]["retained_idle_days"] == 4
    assert money["sample_mix"]["total_idle_days"] == 4
    assert money["production_only"]["avoided_pct"] == pytest.approx(0.058629, rel=1e-3)
    assert money["annual_rs_yr"] < money["unweighted_annual_rs_yr"]
    assert "300 production + 65 idle days/yr" in money["annualisation"]
