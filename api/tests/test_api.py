from datetime import date
import hashlib
import hmac
import json
from pathlib import Path
from time import perf_counter
import numpy as np
import pandas as pd
import pytest

AT = pd.Timestamp("2026-11-02T14:30:00+05:30")


def strict(response):
    assert response.status_code == 200, response.text[:1000]
    value = response.json()
    json.dumps(value, allow_nan=False)
    return value


def new_session(client):
    """A server-issued demo session: (headers for mutations, session id)."""
    data = strict(client.post("/api/demo/session"))
    return {data["header"]: data["token"]}, data["session_id"]


@pytest.mark.parametrize("path,keys", [
    ("health", "status version data_start data_end now readings_rows dataset provenance"),
    ("plant", "name city state description timezone channels tariff contract_demand_kva shift languages furnace casting_yield provenance"),
    ("overview", "now date kpis load annotations heats_today actions machine_health schedule passport"),
    ("timeseries", "resolution columns points provenance"),
    ("heats", "heats by_grade by_shift trend detection provenance"),
    ("actions", "actions totals provenance"),
    ("schedule/tomorrow", "plan_id day rolled_from inputs heat_cycle reference result baseline_slots optimised_slots load bands annual_saving_rs provenance"),
    ("mv", "status excluded_days model baseline_period reporting_period verified series scatter by_measure zero_capex real_data provenance"),
    ("carbon/passport", "product cn_code cbam_covered installation period_start period_end good_t electricity_kwh_per_t direct_t_co2_per_t precursor_t_co2_per_t cbam_embedded_t_co2_per_t indirect_t_co2_per_t total_t_co2_per_t grid_ef_t_per_mwh method data_quality notes heats monthly cbam buyer_scope3_t_co2_per_t provenance"),
    ("renewables", "solar selected day_profile schedule_with_solar open_access fuel_switch water provenance"),
    ("impact", "scenarios ladder round1 monte_carlo tornado scale measures scenarios_measures provenance"),
    ("validation", "real_data heat_detection detectives scheduler round1_reproduced tests assumptions"),
    ("whatsapp/messages", "messages"),
    ("carbon/products", ""),
])
def test_get_contracts(client, path, keys):
    data = strict(client.get("/api/" + path, params={"phone": "test"} if path == "whatsapp/messages" else None))
    if path == "carbon/products":
        assert len(data) == 2 and all(p["provenance"] == "assumption" for p in data)
        return
    if path == "carbon/passport":
        assert {"other_upstream_t_co2_per_t", "product_key", "grade", "title", "coverage", "grid_ef_source", "trend"} <= data.keys()
    assert set(keys.split()) <= data.keys()
    if path == "overview":
        assert len(data["kpis"]) == 5
        assert all(k["provenance"] == "simulated" for k in data["kpis"])
        assert data["load"]["provenance"] == "simulated"
    if path == "validation":
        assert data["real_data"]["provenance"] == "measured"
        assert data["real_data"]["mv"]["features"] == ["weekday", "Maximum_Load_minutes"]
        assert data["scheduler"]["milp_equals_dp"]
        assert data["round1_reproduced"]


def test_no_future_data(client):
    data = strict(client.get("/api/overview"))
    assert all(pd.Timestamp(p["ts"]) < AT for p in data["load"]["points"])
    assert all(pd.Timestamp(p["ts"]) > AT for p in data["load"]["plan"])
    assert all(pd.Timestamp(p["ts"]) <= AT for p in data["annotations"])
    for f in data["actions"]:
        assert all(pd.Timestamp(e["start"]) < AT and pd.Timestamp(e["end"]) <= AT for e in f["evidence"])
    h = strict(client.get("/api/heats"))
    assert all(pd.Timestamp(row["end"]) <= AT for row in h["heats"])
    assert all(row["date"] <= str(AT.date()) for row in h["trend"])
    ts = strict(client.get("/api/timeseries", params={"end": "2026-11-02T23:59:00+05:30"}))
    assert all(pd.Timestamp(p["ts"]) < AT for p in ts["points"])
    mv = strict(client.get("/api/mv"))
    assert all(row["date"] < str(AT.date()) for row in mv["series"])
    pp = strict(client.get("/api/carbon/passport"))
    assert pd.Timestamp(pp["period_end"]) <= AT


def test_heat_detail(client):
    h = strict(client.get("/api/heats"))["heats"][-1]
    assert h["heat_no"] is None or isinstance(h["heat_no"], int)
    data = strict(client.get("/api/heats/" + h["heat_id"]))
    assert {"heat", "trace", "phases", "benchmark_sec_kwh_per_t", "waste_kwh", "waste_rs", "provenance"} <= data.keys()
    assert {p["name"] for p in data["phases"]} == {"ramp", "melt", "hold", "tap"}
    assert all(pd.Timestamp(p["ts"]) < AT for p in data["trace"])
    assert all(pd.Timestamp(p["end"]) <= AT for p in data["phases"])
    assert client.get("/api/heats/20261102-99").status_code == 404


def test_action_status_roundtrip(client):
    h, _ = new_session(client)
    data = strict(client.get("/api/actions", headers=h))
    finding = data["actions"][0]
    # Mutations need a server-issued session token (R2-D2).
    assert client.post("/api/actions/" + finding["id"], json={"status": "done"}).status_code == 401
    changed = strict(client.post("/api/actions/" + finding["id"], json={"status": "done", "assignee": "Ravi", "note": "fixed"}, headers=h))
    assert changed["status"] == "done" and changed["assignee"] == "Ravi"
    done = strict(client.get("/api/actions", params={"status": "done"}, headers=h))["actions"]
    assert any(f["id"] == finding["id"] and f["assignee"] == "Ravi" for f in done)
    strict(client.post("/api/actions/" + finding["id"], json={"status": "open"}, headers=h))
    assert client.post("/api/actions/x", json={"status": "invalid"}, headers=h).status_code == 422
    assert client.post("/api/actions/x", json={"status": "done"}, headers=h).status_code == 404


def test_ingest_auth_and_idempotence(client):
    settings = client.app.state.settings
    body = {"gateway_id": "test", "readings": [{"ts": "2026-11-02T14:29:00+05:30", "office": 12.5}]}
    assert client.post("/api/ingest", json=body).status_code == 403
    settings.ingest_api_key = "test-key"
    try:
        assert client.post("/api/ingest", json=body).status_code == 401
        assert client.post("/api/ingest", json=body, headers={"X-Api-Key": "bad"}).status_code == 401
        s = client.app.state.demo
        stamp = pd.Timestamp(body["readings"][0]["ts"])
        previous_furnace = s.dataset.readings.loc[stamp, "furnace"]
        previous_office = s.dataset.readings.loc[stamp, "office"]
        for _ in range(2):
            data = strict(client.post("/api/ingest", json=body, headers={"X-Api-Key": "test-key"}))
            assert data["accepted"] == 1 and data["rejected"] == 0
        assert s.dataset.readings.loc[stamp, "office"] == 12.5
        assert s.dataset.readings.loc[stamp, "furnace"] == previous_furnace
        persisted = s.store.read_readings(stamp, stamp + pd.Timedelta(minutes=1))
        assert persisted.office.iloc[0] == 12.5
        restore = {"gateway_id": "test", "readings": [{"ts": stamp.isoformat(), "office": previous_office}]}
        strict(client.post("/api/ingest", json=restore, headers={"X-Api-Key": "test-key"}))
    finally:
        settings.ingest_api_key = ""


@pytest.mark.parametrize("row", [
    {"ts": "2026-11-02T14:29:00+05:30", "unknown": 1},
    {"ts": "2026-11-02T14:29:00+05:30", "furnace": -1},
    {"ts": "2026-11-02T14:29:00+05:30", "furnace": 5001},
    {"ts": "2026-11-02T14:29:00+05:30", "furnace": True},
    {"ts": "2026-11-02T14:29:00", "furnace": 1},
    {"ts": "2026-11-02T14:29:01+05:30", "furnace": 1},
    {"ts": "2026-11-02T14:31:00+05:30", "furnace": 1},
])
def test_ingest_validation(client, row):
    client.app.state.settings.ingest_api_key = "key"
    try:
        assert client.post("/api/ingest", json={"gateway_id": "test", "readings": [row]}, headers={"X-Api-Key": "key"}).status_code == 422
    finally:
        client.app.state.settings.ingest_api_key = ""


def test_ingest_row_cap_and_nonfinite(client):
    client.app.state.settings.ingest_api_key = "key"
    try:
        row = {"ts": "2026-11-02T14:29:00+05:30", "furnace": 1}
        assert client.post("/api/ingest", json={"gateway_id": "test", "readings": [row] * 2001}, headers={"X-Api-Key": "key"}).status_code == 422
        raw = '{"gateway_id":"test","readings":[{"ts":"2026-11-02T14:29:00+05:30","furnace":NaN}]}'
        assert client.post("/api/ingest", content=raw, headers={"X-Api-Key": "key", "Content-Type": "application/json"}).status_code == 422
    finally:
        client.app.state.settings.ingest_api_key = ""


def test_schedule_and_solar(client):
    h, _ = new_session(client)
    # A solver run needs a session token on every host.
    assert client.post("/api/schedule/optimise", json={}).status_code == 401
    plain = strict(client.post("/api/schedule/optimise", json={}, headers=h))
    solar = strict(client.post("/api/schedule/optimise", json={"solar_kwp": 350}, headers=h))
    assert plain["result"]["status"] == solar["result"]["status"] == "optimal"
    assert solar["result"]["cost_rs"] < plain["result"]["cost_rs"]
    assert sum(p["pv_kw"] for p in solar["load"]) > 0
    assert solar["annual_saving_rs"] == pytest.approx(solar["result"]["saving_rs"] * 300)
    infeasible = strict(client.post("/api/schedule/optimise", json={"contract_demand_kva": 100}, headers=h))
    assert infeasible["result"]["status"] == "infeasible" and infeasible["result"]["cost_rs"] is None
    for body in ({"n_heats": 0}, {"n_heats": 17}, {"n_heats": 1.5}, {"buffer_max": -1}, {"solar_kwp": -1}, {"power_supplies": 0}, {"extra": 1}):
        assert client.post("/api/schedule/optimise", json=body, headers=h).status_code == 422


def test_renewables_plan(client):
    result = strict(client.post("/api/renewables/plan", json={"kwp": 123, "solar_share": .5}))
    assert result["selected"]["kwp"] == 123
    assert result["fuel_switch"]["cupola_vs_induction"]["solar_share"] == .5
    assert client.post("/api/renewables/plan", json={"kwp": 351}).status_code == 422
    assert client.post("/api/renewables/plan", json={"solar_share": 1.1}).status_code == 422


def test_pdf_and_periods(client):
    for period in ("last_30d", "baseline", "reporting"):
        result = strict(client.get("/api/carbon/passport", params={"period": period}))
        assert result["provenance"] == "simulated"
        pdf = client.get("/api/carbon/passport.pdf", params={"period": period})
        assert pdf.status_code == 200
        assert pdf.headers["content-type"] == "application/pdf"
        assert pdf.content.startswith(b"%PDF-")
        assert pdf.headers["content-disposition"] == f'inline; filename="UrjaLens_Carbon_Passport_{period}.pdf"'


def test_webhook_and_stub_simulator(client, monkeypatch):
    from urjalens_api.routes import whatsapp
    monkeypatch.setattr(whatsapp, "bot_module", lambda: None)
    h, _ = new_session(client)
    assert client.post("/api/whatsapp/simulate", json={"phone": "test", "text": "help", "lang": "en"}).status_code == 401
    reply = strict(client.post("/api/whatsapp/simulate", json={"phone": "test", "text": "help", "lang": "en"}, headers=h))
    assert reply["replies"][0]["text"] == "Bot not available"
    assert "buttons" not in reply["replies"][0] and "list" not in reply["replies"][0]
    assert reply["lang"] == "en"
    history = strict(client.get("/api/whatsapp/messages", params={"phone": "test"}, headers=h))["messages"]
    assert [m["direction"] for m in history][-2:] == ["in", "out"]
    assert all(pd.Timestamp(m["ts"]) <= AT for m in history)
    response = client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "test-verify", "hub.challenge": "123"})
    assert response.status_code == 200 and response.text == "123"
    assert client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "bad"}).status_code == 403
    # Fail closed: no app secret configured means no unauthenticated webhook.
    assert client.post("/api/whatsapp/webhook", json={"entry": []}).status_code == 503
    settings = client.app.state.settings
    settings.whatsapp_app_secret = "test-secret"
    try:
        raw = b'{"entry":[]}'
        assert client.post("/api/whatsapp/webhook", content=raw).status_code == 401
        assert client.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": "sha256=" + "0" * 64}).status_code == 401
        signature = "sha256=" + hmac.new(b"test-secret", raw, hashlib.sha256).hexdigest()
        strict(client.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"}))
    finally:
        settings.whatsapp_app_secret = ""
    assert client.post("/api/demo/reset").status_code == 401
    strict(client.post("/api/demo/reset", headers=h))
    assert not strict(client.get("/api/whatsapp/messages", params={"phone": "test"}, headers=h))["messages"]
    assert not client.app.state.demo.store.action_states("demo-public")
    assert client.get("/api/whatsapp/messages").status_code == 422


def test_real_bot_adapter(client):
    from urjalens_api.bot_data import DemoBotData
    data = DemoBotData(client.app.state.demo, AT)
    brief = data.daily_brief()
    assert {"date", "heats", "liquid_t", "sec_kwh_per_t_good", "baseline_sec", "target_sec", "wasted_rs", "verified_saving_rs_month", "top_actions", "peak_share", "pf"} <= brief.keys()
    assert data.live_status()["furnace_state"] in ("melting", "holding", "tapping", "idle", "unknown")
    assert data.tomorrow_plan()["status"] == "optimal"
    h, _ = new_session(client)
    response = strict(client.post("/api/whatsapp/simulate", json={"phone": "integration", "text": "brief", "lang": "en"}, headers=h))
    assert response["replies"]
    payload = {"entry": [{"changes": [{"value": {"messages": [{"id": "wamid.integration-1", "from": "webhook-integration", "type": "text", "text": {"body": "help"}}]}}]}]}
    raw = json.dumps(payload).encode()
    headers = {"X-Hub-Signature-256": "sha256=" + hmac.new(b"test-secret", raw, hashlib.sha256).hexdigest(), "Content-Type": "application/json"}
    settings = client.app.state.settings
    settings.whatsapp_app_secret = "test-secret"
    try:
        first = strict(client.post("/api/whatsapp/webhook", content=raw, headers=headers))
        retry = strict(client.post("/api/whatsapp/webhook", content=raw, headers=headers))
    finally:
        settings.whatsapp_app_secret = ""
    assert first["duplicates"] == 0 and retry["duplicates"] == 1
    # Real webhook users live in the server-side "whatsapp" session; a browser cannot read it.
    history = client.app.state.demo.store.messages("whatsapp|webhook-integration")
    assert [row["direction"] for row in reversed(history)] == ["in", "out"]
    assert not strict(client.get("/api/whatsapp/messages", params={"phone": "webhook-integration"}))["messages"]
    assert not strict(client.get("/api/whatsapp/messages", params={"phone": "webhook-integration"}, headers=h))["messages"]
    assert client.get("/api/whatsapp/messages", params={"phone": "webhook-integration"}, headers={"X-UrjaLens-Session": "whatsapp"}).status_code == 401
    assert client.app.state.demo.store.message_status("wamid.integration-1") == "done"


def test_coarsening_invalid_queries_and_early_replay(client):
    data = strict(client.get("/api/timeseries", params={"start": "2026-07-06T00:00:00+05:30", "res": "1min"}))
    assert len(data["points"]) <= 5000 and data["resolution"] != "1min"
    for params in ({"at": "invalid"}, {"at": "2025-01-01T00:00:00+05:30"}, {"at": "2026-11-02T14:30:00"}):
        assert client.get("/api/health", params=params).status_code == 422
    assert client.get("/api/timeseries", params={"channels": "unknown"}).status_code == 422
    assert client.get("/api/timeseries", params={"res": "2min"}).status_code == 422
    assert client.get("/api/actions", params={"status": "bad"}).status_code == 422
    early = "2026-07-06T12:00:00+05:30"
    for path in ("overview", "mv", "heats", "carbon/passport", "renewables", "validation"):
        result = strict(client.get("/api/" + path, params={"at": early}))
        if path == "overview":
            assert "Last 7 full production days" in result["kpis"][0]["context"] or result["heats_today"]["done"] >= 4


@pytest.mark.parametrize("at", ["2026-07-06T00:00:00+05:30", "2026-07-06T00:01:00+05:30"])
def test_empty_and_first_minute_replay(client, at):
    for path in ("overview", "timeseries", "heats", "mv", "actions", "carbon/passport", "renewables", "validation"):
        strict(client.get("/api/" + path, params={"at": at}))


def test_warm_overview_latency(client):
    strict(client.get("/api/overview"))
    measurements = []
    for _ in range(5):
        started = perf_counter()
        strict(client.get("/api/overview"))
        measurements.append((perf_counter() - started) * 1000)
    assert max(measurements) < 300, measurements


def test_warm_start_cache(client):
    from urjalens_api.demo import DemoState
    from urjalens_api.settings import Settings
    s = client.app.state.demo
    started = perf_counter()
    warmed = DemoState(s.settings)
    try:
        assert warmed.warm and warmed.today == date(2026, 11, 2)
        assert (perf_counter() - started) < 5
    finally:
        warmed.store.close()


def test_rollover_serves_old_state_until_atomic_swap(client, monkeypatch):
    import copy
    import threading
    import urjalens_api.main as main
    old = client.app.state.demo
    replacement = copy.copy(old)
    replacement.today = date(2026, 11, 3)
    building, release = threading.Event(), threading.Event()
    def builder(settings, current):
        assert current == date(2026, 11, 3)
        building.set()
        assert release.wait(5)
        return replacement
    monkeypatch.setattr(main, "DemoState", builder)
    future = client.portal.start_task_soon(main.rebuild_for_date, client.app, date(2026, 11, 3))
    try:
        assert building.wait(5)
        assert client.app.state.demo is old
        strict(client.get("/api/health"))
        release.set()
        future.result(timeout=5)
        assert client.app.state.demo is replacement
    finally:
        release.set()
        future.result(timeout=5)
        # The replacement shares the old store here, so the swap did not close it.
        assert old.store._conn.execute("SELECT 1").fetchone() == (1,)
        client.app.state.demo = old


def test_bot_heat_log_is_durable(client):
    from urjalens_api.bot_data import DemoBotData
    from urjalens_api.demo import DemoState
    from urjalens_api import services
    s = client.app.state.demo
    original = s.dataset.heat_log.copy()
    today = services.visible_heats(s, AT)
    heat = today.loc[(today.start >= AT.normalize()) & today.heat_no.notna()].iloc[-1]
    number = services.heat_number(heat.heat_no)
    candidates = today.loc[(today.start >= AT.normalize()) & (today.heat_no.isna() | (today.heat_no.map(services.heat_number) == number))]
    expected = candidates.sort_values("end").iloc[-1]
    # Operator mode only (HEAT_LOG_WRITES=1); the default is a session preview.
    s.settings.heat_log_writes = True
    try:
        reply = DemoBotData(s, AT).log_heat(number, heat.grade, 1.42)
        assert reply["ok"] and reply["heat_id"] == expected.heat_id
        assert reply["saved_to_plant_log"] is True and reply["preview"] is False
        assert reply["sec_kwh_per_t"] == pytest.approx(expected.kwh / 1.42)
        warmed = DemoState(s.settings)
        try:
            row = warmed.heats.loc[warmed.heats.heat_id == expected.heat_id].iloc[0]
            assert row.tonnes == 1.42
        finally:
            warmed.store.close()
    finally:
        s.settings.heat_log_writes = False
        s.dataset.heat_log = original
        s.store.write_table("heat_log", original)
        s.refresh()


def test_json_safety():
    from urjalens_api.jsonsafe import jsonsafe
    result = jsonsafe({"n": np.float64(np.nan), "p": float("inf"), "m": -float("inf"), "i": np.int64(3), "b": np.bool_(True), "date": AT, "na": pd.NA, "nat": pd.NaT})
    assert result["n"] is result["p"] is result["m"] is result["na"] is result["nat"] is None
    json.dumps(result, allow_nan=False)


def test_spa_security_and_docs(client, tmp_path):
    settings = client.app.state.settings
    previous = settings.web_dist
    (tmp_path / "index.html").write_text("<html>UrjaLens</html>")
    settings.web_dist = tmp_path
    try:
        for path in ("/", "/scheduler", "/evidence"):
            response = client.get(path)
            assert response.status_code == 200 and "UrjaLens" in response.text
            assert response.headers["x-content-type-options"] == "nosniff"
            assert "strict-origin" in response.headers["referrer-policy"]
            assert "object-src 'none'" in response.headers["content-security-policy"]
        assert client.get("/api/missing").status_code == 404
        assert client.get("/api/docs").status_code == 200
        assert client.get("/api/openapi.json").status_code == 200
        assert "gzip" == client.get("/api/overview").headers.get("content-encoding")
        cors = client.options("/api/overview", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
        assert cors.headers["access-control-allow-origin"] == "http://localhost:5173"
    finally:
        settings.web_dist = previous


def test_passport_pdf_one_page_with_baseline(client):
    import base64
    import re
    import zlib

    def text(pdf):
        streams = re.findall(rb"stream\r?\n(.*?)endstream", pdf, re.S)
        return b" ".join(zlib.decompress(base64.a85decode(raw.strip(), adobe=True)) for raw in streams)

    current = client.get("/api/carbon/passport.pdf")
    baseline = client.get("/api/carbon/passport.pdf", params={"period": "baseline"})
    assert current.status_code == baseline.status_code == 200
    for pdf in (current.content, baseline.content):
        assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
        assert b"Passport ID" in text(pdf) and b"Why actual values matter" in text(pdf)
    assert b"before UrjaLens" in text(current.content)
    assert b"before UrjaLens" not in text(baseline.content)


def test_tn_tariff_contract(client):
    t = strict(client.get("/api/plant"))["tariff"]
    assert t["name"] == "TNERC HT Tariff I (T.O. 7 of 2026)" and t["billing_unit"] == "kWh"
    # T.O. 7 of 2026 para 3.1.1.6: tiered PF compensation on the whole deficit from 0.90.
    assert [(x["pf_at_or_above"], x["rs_share_per_point"]) for x in t["pf_penalty_tiers"]] == [(0.85, 0.01), (0.75, 0.015), (0.0, 0.02)]
    assert "1.5% per 0.01" in t["pf_rule"]
    assert t["energy_rs_per_unit"] == t["energy_rs_per_kvah"] == 7.5
    assert t["demand_rs_per_kva_month"] == 608 and t["demand_floor_kva"] == pytest.approx(1710)
    assert t["pf_penalty_below"] == 0.9 and "confirm" in t["note"]
    bands = t["bands"]
    assert bands[0]["start_hour"] == 0 and bands[-1]["end_hour"] == 24
    assert all(a["end_hour"] == b["start_hour"] for a, b in zip(bands, bands[1:]))
    assert {(b["band"], b["label"]) for b in bands} >= {("peak", "Peak ×1.25"), ("night", "Night ×0.95")}
    overview = strict(client.get("/api/overview"))
    assert "night" in {b["band"] for b in overview["load"]["bands"]}


def test_schedule_plan_reference_and_cycle(client):
    plan = strict(client.get("/api/schedule/tomorrow"))
    # R2-D4: 5-minute slots; the p75 cycle (71 min) is rounded up to 15 slots = 75 min.
    assert plan["day"] == "2026-11-03" and plan["inputs"]["slot_minutes"] == 5
    cycle = plan["heat_cycle"]
    assert cycle["slots"] == 15 and cycle["minutes"] == 75 and cycle["profile_kw"][-1] == 0 and cycle["rounding"] == "up"
    assert cycle["kwh_per_heat"] == pytest.approx(905.25)
    assert plan["reference"]["feasible"] and plan["reference"]["violations"] == []
    assert plan["reference"]["method"] == "tariff-blind feasible plan nearest the usual start hours"
    assert plan["reference"]["configured_violations"]
    assert plan["result"]["saving_rs"] > 0
    assert plan["annual_saving_rs"] == pytest.approx(plan["result"]["saving_rs"] * 300)
    # No heat may start before 06:00 or overlap: starts are at least one cycle apart.
    starts = [pd.Timestamp(s) for s in plan["result"]["starts"]]
    assert starts[0].hour >= 6 and all((b - a).total_seconds() >= 75 * 60 for a, b in zip(starts, starts[1:]))
    assert plan["explanation"]["napkin"] and plan["explanation"]["saving_rs"] == pytest.approx(plan["result"]["saving_rs"])
    # An infeasible reference suppresses the saving (tiny buffer).
    tight = strict(client.post("/api/schedule/optimise", json={"contract_demand_kva": 100}, headers=new_session(client)[0]))
    assert tight["result"]["status"] == "infeasible" and tight["annual_saving_rs"] is None


def test_plan_id_round_trip_and_rollover(client):
    from urjalens_api.bot_data import DemoBotData
    h, sid = new_session(client)
    custom = strict(client.post("/api/schedule/optimise", json={"n_heats": 10, "solar_kwp": 200}, headers=h))
    default = strict(client.get("/api/schedule/tomorrow"))
    assert custom["plan_id"] != default["plan_id"] and len(custom["plan_id"]) == 16
    again = strict(client.post("/api/schedule/optimise", json={"n_heats": 10, "solar_kwp": 200}, headers=h))
    assert again["plan_id"] == custom["plan_id"]                    # deterministic, immutable id
    # The custom plan lives in the solving session's scope, as its bot sees it.
    data = DemoBotData(client.app.state.demo, AT, sid)
    plan = data.tomorrow_plan(custom["plan_id"])
    assert plan["plan_id"] == custom["plan_id"] and plan["custom"] is True
    assert plan["starts"] == custom["result"]["starts"] and plan["n_heats"] == 10
    assert plan["saving_rs_day"] == pytest.approx(custom["result"]["saving_rs"])
    assert {"day", "rolled_from", "baseline_starts", "heats_moved_out_of_peak", "status", "mould_ready", "provenance"} <= plan.keys()
    assert plan["mould_ready"]["initial_heats"] == 4
    assert data.tomorrow_plan()["plan_id"] == default["plan_id"]
    assert data.tomorrow_plan("0123456789abcdef")["status"] == "unknown_plan"
    assert data.tomorrow_plan("../etc")["status"] == "unknown_plan"
    # Saturday: tomorrow is Sunday, so the plan rolls to Monday.
    saturday = strict(client.get("/api/schedule/tomorrow", params={"at": "2026-10-31T20:00:00+05:30"}))
    assert saturday["day"] == "2026-11-02" and saturday["rolled_from"] == "2026-11-01"
    assert saturday["next_production_day"] == "Next production day · Mon 2 Nov"
    # R2SOL14: a plan expires at its first planned start on the dispatch clock, so
    # today's plan (first heat this morning) is no longer valid, nor a past day's.
    expired = DemoBotData(client.app.state.demo, AT).tomorrow_plan(saturday["plan_id"])
    assert expired["status"] == "unknown_plan" and expired["reason"] == "expired"
    friday = strict(client.get("/api/schedule/tomorrow", params={"at": "2026-10-30T20:00:00+05:30"}))
    assert friday["day"] == "2026-10-31"
    assert DemoBotData(client.app.state.demo, AT).tomorrow_plan(friday["plan_id"])["status"] == "unknown_plan"


def test_overview_plan_overlay_comes_from_todays_milp(client):
    data = strict(client.get("/api/overview"))
    sched = data["schedule"]
    assert sched["is_today"] and sched["reference_feasible"] and sched["slot_minutes"] == 5
    assert sched["heat_minutes"] == 75 and sched["plan_id"]
    plan = data["load"]["plan"]
    # 14:40 is inside the MILP heat that starts at 14:40 on this plan; 21:15 is after the last heat.
    starts = [pd.Timestamp(s) for s in sched["optimised"]]
    furnace = {pd.Timestamp(p["ts"]): p["furnace_plan_kw"] for p in plan}
    for ts, kw in furnace.items():
        running = any(s <= ts < s + pd.Timedelta(minutes=60) for s in starts)
        if running:
            assert kw > 0
    assert max(furnace.values()) == pytest.approx(1160)
    tiles = {k["id"]: k for k in data["kpis"]}
    # R2-D6: the measured value is labelled with its usable-day count; the band is in kWh only.
    money = strict(client.get("/api/mv"))["money"]
    assert tiles["savings_month"]["label"] == f"Estimated savings on twin, {money['days']} usable days"
    assert tiles["savings_month"]["value"] == pytest.approx(money["measured_rs"] / 1e5)
    assert "kWh" in tiles["savings_month"]["delta_label"] and "\u00b1" not in tiles["savings_month"]["delta_label"]
    # One PF assumption for the contract-demand line (Overview = Scheduler).
    plan_inputs = strict(client.get("/api/schedule/tomorrow"))["inputs"]
    assert data["load"]["contract_demand_pf"] == plan_inputs["power_factor"]
    assert data["load"]["contract_demand_kw"] == pytest.approx(plan_inputs["contract_demand_kw"])
    assert tiles["peak_share"]["label"].endswith("(kWh)")


def test_actions_group_totals_and_risk(client):
    data = strict(client.get("/api/actions", params={"window": "30d"}))
    cards = data["actions"]
    assert len({c["root_cause"] for c in cards}) == len(cards)
    for c in cards:
        assert {"kind", "occurrences", "first_seen", "last_seen", "group_ids"} <= c.keys()
        assert c["occurrences"] == len(c["group_ids"]) and c["first_seen"] <= c["last_seen"]
    opportunities = [c for c in cards if c["kind"] == "opportunity"]
    risks = [c for c in cards if c["kind"] == "risk"]
    assert data["totals"]["open_rs_per_month"] == pytest.approx(sum(c["rs_per_month"] for c in opportunities))
    assert data["totals"]["risk_rs_per_month"] == pytest.approx(sum(c["rs_per_month"] for c in risks))
    spike = next(c for c in strict(client.get("/api/actions"))["actions"] if c["detective"] == "max_demand")
    p = spike["params"]
    assert spike["kind"] == "risk" and p["billable_floor_kva"] == pytest.approx(1710)
    assert spike["rs_per_month"] == pytest.approx((p["max_kva"] - max(p["other_day_md_kva"], 1710)) * 608)
    assert not any(c["detective"] == "off_shift_idle" and c["channel"] == "cooling" for c in cards)
    # Updating one member updates the whole group.
    group = next(c for c in cards if len(c["group_ids"]) > 1)
    h, sid = new_session(client)
    changed = strict(client.post("/api/actions/" + group["group_ids"][0], json={"status": "done"}, headers=h))
    assert set(group["group_ids"]) <= set(changed["group_ids"])
    states = client.app.state.demo.store.action_states(sid)
    assert all(states[i]["status"] == "done" for i in group["group_ids"])
    strict(client.post("/api/demo/reset", headers=h))


def test_session_isolation_of_actions_messages_and_reset(client, monkeypatch):
    from urjalens_api.routes import whatsapp
    monkeypatch.setattr(whatsapp, "bot_module", lambda: None)
    (a, sid_a), (b, sid_b) = new_session(client), new_session(client)
    assert sid_a != sid_b
    finding = strict(client.get("/api/actions", headers=a))["actions"][0]
    strict(client.post("/api/actions/" + finding["id"], json={"status": "assigned", "assignee": "Ravi"}, headers=a))
    mine = {f["id"]: f for f in strict(client.get("/api/actions", params={"status": "assigned"}, headers=a))["actions"]}
    theirs = {f["id"]: f for f in strict(client.get("/api/actions", headers=b))["actions"]}
    anonymous = {f["id"]: f for f in strict(client.get("/api/actions"))["actions"]}
    assert mine[finding["id"]]["assignee"] == "Ravi"
    assert theirs[finding["id"]]["status"] == "open" and theirs[finding["id"]]["assignee"] is None
    assert anonymous[finding["id"]]["status"] == "open"
    strict(client.post("/api/whatsapp/simulate", json={"phone": sid_a, "text": "help"}, headers=a))
    assert strict(client.get("/api/whatsapp/messages", params={"phone": sid_a}, headers=a))["messages"]
    assert not strict(client.get("/api/whatsapp/messages", params={"phone": sid_a}, headers=b))["messages"]
    strict(client.post("/api/whatsapp/simulate", json={"phone": sid_b, "text": "help"}, headers=b))
    strict(client.post("/api/demo/reset", headers=a))
    assert not strict(client.get("/api/whatsapp/messages", params={"phone": sid_a}, headers=a))["messages"]
    assert strict(client.get("/api/whatsapp/messages", params={"phone": sid_b}, headers=b))["messages"]
    assert not client.app.state.demo.store.action_states(sid_a)
    # Forged, client-chosen or tampered tokens are rejected; the old header is ignored.
    token = a["X-UrjaLens-Session"]
    for bad in ("whatsapp", "demo-public", sid_a, token[:-1] + ("0" if token[-1] != "0" else "1"), "demo-a|b", "x" * 80):
        assert client.get("/api/actions", headers={"X-UrjaLens-Session": bad}).status_code == 401
        assert client.post("/api/demo/reset", headers={"X-UrjaLens-Session": bad}).status_code == 401
    assert client.post("/api/demo/reset", headers={"X-Demo-Session": sid_a}).status_code == 401
    strict(client.post("/api/demo/reset", headers=b))


def test_bot_data_contract_session_store_and_bill(client):
    from urjalens_api.bot_data import DemoBotData
    s = client.app.state.demo
    one, two = DemoBotData(s, AT, "demo-111111111111"), DemoBotData(s, AT, "demo-222222222222")
    one.store().set_meta("bot.lang.x", "ta")
    assert one.store().get_meta("bot.lang.x") == "ta" and two.store().get_meta("bot.lang.x") is None
    assert s.store.get_meta("demo-111111111111|bot.lang.x") == "ta"
    brief = one.daily_brief()
    assert brief["date"] == "2026-10-31"                 # Monday's brief covers Saturday
    assert brief["target_basis"].startswith("Annual-model practice ratio") and "Round-1" not in brief["target_basis"]
    assert brief["target_sec"] == pytest.approx(brief["baseline_sec"] * 1357.0 / 1510.0, rel=2e-3)
    assert all("kind" in a for a in one.actions())
    bill = one.bill()
    assert bill["month"] == "2026-11" and bill["provenance"] == "simulated" and bill["tariff_name"].startswith("TNERC HT Tariff I")
    assert bill["floor_kva"] == pytest.approx(1710) and bill["billable_kva"] == pytest.approx(max(bill["md_kva"], 1710))
    assert bill["demand_rs"] == pytest.approx(bill["billable_kva"] * 608)
    assert bill["total_rs"] == pytest.approx(bill["energy_rs"] + bill["demand_rs"] + bill["pf_penalty_rs"])
    assert {"month", "days", "kwh", "kvah", "md_kva", "billable_kva", "floor_kva", "pf", "energy_rs", "demand_rs", "pf_penalty_rs", "total_rs", "tariff_name"} <= bill.keys()
    october = one.bill("2026-10")
    assert october["days"] == 31 and october["kwh"] > bill["kwh"]
    live = one.live_status()
    assert live["furnace_state"] in ("melting", "holding", "tapping", "idle", "unknown")
    if live["furnace_state"] == "holding":
        assert live["furnace_kw"] <= 1.15 * 220
    s.store.reset_session("demo-111111111111")


def test_carbon_products_and_per_grade_worksheets(client):
    products = strict(client.get("/api/carbon/products"))
    assert [(p["key"], p["cn_code"], p["grade"]) for p in products] == [("sg_fitting", "7307 19 10", "SG500-7"), ("grey_fitting", "7307 11 90", "FG260")]
    sg = strict(client.get("/api/carbon/passport"))
    grey = strict(client.get("/api/carbon/passport", params={"product": "grey_fitting"}))
    assert sg["product_key"] == "sg_fitting" and grey["product_key"] == "grey_fitting"
    assert {h["grade"] for h in sg["heats"]} == {"SG500-7"} and {h["grade"] for h in grey["heats"]} == {"FG260"}
    for p in (sg, grey):
        assert p["title"] == "Illustrative supplier emissions worksheet" and p["grid_ef_t_per_mwh"] == 0.675
        assert p["other_upstream_t_co2_per_t"] > 0
        assert p["total_t_co2_per_t"] == pytest.approx(p["cbam_embedded_t_co2_per_t"] + p["other_upstream_t_co2_per_t"] + p["indirect_t_co2_per_t"])
        assert 0.9 < p["coverage"]["share_furnace_kwh_matched"] <= 1 and p["coverage"]["furnace_kwh_unmatched"] > 0
        assert all("other_upstream_t_co2_per_t" in w for w in p["trend"])
    assert client.get("/api/carbon/passport", params={"product": "pump casing"}).status_code == 422
    pdf = client.get("/api/carbon/passport.pdf", params={"product": "grey_fitting"})
    assert pdf.status_code == 200 and "grey_fitting" in pdf.headers["content-disposition"]


def test_mv_labels_and_insufficient_data(client):
    data = strict(client.get("/api/mv"))
    assert data["status"] == "ok" and isinstance(data["excluded_days"], list)
    assert all(m["method"] == "Sub-meter engineering estimate" for m in data["by_measure"])
    assert data["labels"]["result"] == "Estimated on twin" and data["fit_label"].startswith("Meets prototype daily fit criteria")
    assert data["reconciliation"]["scenario"] == "tn_ht" and "21,600" in data["reconciliation"]["note"]
    assert data["zero_capex"]["recovery_months"] > 0 and data["zero_capex"]["cash_36m"]["months"] == 36
    early = strict(client.get("/api/mv", params={"at": "2026-07-06T12:00:00+05:30"}))
    assert early["status"] == "insufficient_data" and early["verified_saving_rs_month"] is None
    overview = strict(client.get("/api/overview", params={"at": "2026-07-06T12:00:00+05:30"}))
    tile = next(k for k in overview["kpis"] if k["id"] == "savings_month")
    assert tile["value"] is None and tile["display"] == "—"


def test_heat_flags_and_targets(client):
    data = strict(client.get("/api/heats", params={"start": "2026-10-20T00:00:00+05:30"}))
    allowed = {None, "long_hold", "high_sec", "possible_merged", "missing_log", "implausible_tonnage"}
    assert {h["flag"] for h in data["heats"]} <= allowed
    for h in data["heats"]:
        if h["hold_min"] > 15 and h["flag"] is None:
            raise AssertionError("A hold above 15 min must be flagged")
        if h["flag"] is not None:
            assert h["flag"] == h["flags"][0]
    assert any(h["flag"] == "long_hold" for h in data["heats"])
    grades = {g["grade"]: g for g in data["by_grade"]}
    assert grades["FG260"]["target_sec_kwh_per_t"] == 600 and grades["FG260"]["melt_benchmark_kwh_per_t"] == 560
    assert grades["SG500-7"]["target_sec_kwh_per_t"] == 625 and grades["SG500-7"]["melt_benchmark_kwh_per_t"] == 585


def test_impact_scenarios_ladder_and_scale(client):
    data = strict(client.get("/api/impact"))
    keys = [s["key"] for s in data["scenarios"]]
    assert keys == ["tn_ht", "round1"]
    r1 = data["scenarios"][1]
    assert round(r1["bill_saved_rs"] / 1e5, 1) == 83.1 and round(r1["t_co2_saved"]) == 388
    assert data["monte_carlo"]["label"] == "5,000 of 5,000 assumed draws"
    assert [r["key"] for r in data["ladder"]] == ["round1_modelled", "monte_carlo", "tn_modelled", "twin_estimated"]
    # The middle estimate comes first; the larger figure is labelled as the case where every fix is kept up.
    rung = {r["key"]: r for r in data["ladder"]}
    assert rung["monte_carlo"]["value_rs_yr"] == data["monte_carlo"]["bill_saved_rs"]["p50"] < rung["tn_modelled"]["value_rs_yr"]
    assert rung["tn_modelled"]["label"] == "If every fix is kept up"
    assert all({"label", "value_rs_yr", "low_rs_yr", "high_rs_yr", "basis", "provenance"} <= r.keys() for r in data["ladder"])
    assert data["scale"]["plants"] == 1000 and data["scale"]["avg_plant_gwh"] == 2.0
    assert data["scale"]["gwh_yr"] == pytest.approx(2000 * data["scenarios"][0]["kwh_saved_pct"])
    assert data["measures"] == data["scenarios_measures"]["tn_ht"]


def test_renewables_screening_fields(client):
    data = strict(client.get("/api/renewables"))
    oa = data["open_access"]
    assert 0 < oa["coverage_share"] < 1 and oa["landed_rs_per_kwh_note"] == "quote needed"
    assert oa["charges"] and "green attributes" in oa["green_attributes_note"]
    assert {"saving_rs_yr", "payback_yr"} <= data["selected"]["zero_export"].keys()
    if data["selected"]["at_roof_limit"]:
        assert data["selected"]["label"] == "best tested size at the assumed roof limit"
    assert data["fuel_switch"]["cupola_vs_induction"]["break_even_coke_ratio"] > 0


def test_ingest_provenance_is_simulated_by_default(client):
    client.app.state.settings.ingest_api_key = "key"
    try:
        s = client.app.state.demo
        stamp = pd.Timestamp("2026-11-02T14:28:00+05:30")
        office = float(s.dataset.readings.loc[stamp, "office"])
        body = {"gateway_id": "sim", "readings": [{"ts": stamp.isoformat(), "office": office}]}
        data = strict(client.post("/api/ingest", json=body, headers={"X-Api-Key": "key"}))
        assert data["provenance"] == "simulated"
    finally:
        client.app.state.settings.ingest_api_key = ""
