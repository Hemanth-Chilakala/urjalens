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


@pytest.mark.parametrize("path,keys", [
    ("health", "status version data_start data_end now readings_rows dataset provenance"),
    ("plant", "name city state description timezone channels tariff contract_demand_kva shift languages furnace casting_yield provenance"),
    ("overview", "now date kpis load annotations heats_today actions machine_health schedule passport"),
    ("timeseries", "resolution columns points provenance"),
    ("heats", "heats by_grade by_shift trend detection provenance"),
    ("actions", "actions totals provenance"),
    ("schedule/tomorrow", "day inputs result baseline_slots optimised_slots load bands annual_saving_rs provenance"),
    ("mv", "model baseline_period reporting_period verified series scatter by_measure zero_capex real_data provenance"),
    ("carbon/passport", "product cn_code cbam_covered installation period_start period_end good_t electricity_kwh_per_t direct_t_co2_per_t precursor_t_co2_per_t cbam_embedded_t_co2_per_t indirect_t_co2_per_t total_t_co2_per_t grid_ef_t_per_mwh method data_quality notes heats monthly cbam buyer_scope3_t_co2_per_t provenance"),
    ("renewables", "solar selected day_profile schedule_with_solar open_access fuel_switch water provenance"),
    ("impact", "round1 monte_carlo tornado scale provenance"),
    ("validation", "real_data heat_detection detectives scheduler round1_reproduced tests assumptions"),
    ("whatsapp/messages", "messages"),
])
def test_get_contracts(client, path, keys):
    data = strict(client.get("/api/" + path))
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
    data = strict(client.get("/api/actions"))
    finding = data["actions"][0]
    changed = strict(client.post("/api/actions/" + finding["id"], json={"status": "done", "assignee": "Ravi", "note": "fixed"}))
    assert changed["status"] == "done" and changed["assignee"] == "Ravi"
    done = strict(client.get("/api/actions", params={"status": "done"}))["actions"]
    assert any(f["id"] == finding["id"] and f["assignee"] == "Ravi" for f in done)
    strict(client.post("/api/actions/" + finding["id"], json={"status": "open"}))
    assert client.post("/api/actions/x", json={"status": "invalid"}).status_code == 422
    assert client.post("/api/actions/x", json={"status": "done"}).status_code == 404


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
    plain = strict(client.post("/api/schedule/optimise", json={}))
    solar = strict(client.post("/api/schedule/optimise", json={"solar_kwp": 350}))
    assert plain["result"]["status"] == solar["result"]["status"] == "optimal"
    assert solar["result"]["cost_rs"] < plain["result"]["cost_rs"]
    assert sum(p["pv_kw"] for p in solar["load"]) > 0
    assert solar["annual_saving_rs"] == pytest.approx(solar["result"]["saving_rs"] * 300)
    infeasible = strict(client.post("/api/schedule/optimise", json={"contract_demand_kva": 100}))
    assert infeasible["result"]["status"] == "infeasible" and infeasible["result"]["cost_rs"] is None
    for body in ({"n_heats": 0}, {"n_heats": 17}, {"n_heats": 1.5}, {"buffer_max": -1}, {"solar_kwp": -1}, {"power_supplies": 0}, {"extra": 1}):
        assert client.post("/api/schedule/optimise", json=body).status_code == 422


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
    reply = strict(client.post("/api/whatsapp/simulate", json={"phone": "test", "text": "help", "lang": "en"}))
    assert reply["replies"][0]["text"] == "Bot not available"
    assert "buttons" not in reply["replies"][0] and "list" not in reply["replies"][0]
    assert reply["lang"] == "en"
    history = strict(client.get("/api/whatsapp/messages", params={"phone": "test"}))["messages"]
    assert [m["direction"] for m in history][-2:] == ["in", "out"]
    assert all(pd.Timestamp(m["ts"]) <= AT for m in history)
    response = client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "test-verify", "hub.challenge": "123"})
    assert response.status_code == 200 and response.text == "123"
    assert client.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "bad"}).status_code == 403
    strict(client.post("/api/whatsapp/webhook", json={"entry": []}))
    settings = client.app.state.settings
    settings.whatsapp_app_secret = "test-secret"
    try:
        raw = b'{"entry":[]}'
        assert client.post("/api/whatsapp/webhook", content=raw).status_code == 401
        signature = "sha256=" + hmac.new(b"test-secret", raw, hashlib.sha256).hexdigest()
        strict(client.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"}))
    finally:
        settings.whatsapp_app_secret = ""
    strict(client.post("/api/demo/reset"))
    assert not strict(client.get("/api/whatsapp/messages"))["messages"]
    assert not client.app.state.demo.store.action_states()


def test_real_bot_adapter(client):
    from urjalens_api.bot_data import DemoBotData
    data = DemoBotData(client.app.state.demo, AT)
    brief = data.daily_brief()
    assert {"date", "heats", "liquid_t", "sec_kwh_per_t_good", "baseline_sec", "target_sec", "wasted_rs", "verified_saving_rs_month", "top_actions", "peak_share", "pf"} <= brief.keys()
    assert data.live_status()["furnace_state"] in ("off", "melting", "holding")
    assert data.tomorrow_plan()["status"] == "optimal"
    response = strict(client.post("/api/whatsapp/simulate", json={"phone": "integration", "text": "brief", "lang": "en"}))
    assert response["replies"]
    payload = {"entry": [{"changes": [{"value": {"messages": [{"from": "webhook-integration", "type": "text", "text": {"body": "help"}}]}}]}]}
    strict(client.post("/api/whatsapp/webhook", json=payload))
    history = strict(client.get("/api/whatsapp/messages", params={"phone": "webhook-integration"}))["messages"]
    assert [row["direction"] for row in history] == ["in", "out"]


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
        client.app.state.demo = old
        client.app.state.retired.remove(old)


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
    try:
        reply = DemoBotData(s, AT).log_heat(number, heat.grade, 1.42)
        assert reply["ok"] and reply["heat_id"] == expected.heat_id
        assert reply["sec_kwh_per_t"] == pytest.approx(expected.kwh / 1.42)
        warmed = DemoState(s.settings)
        try:
            row = warmed.heats.loc[warmed.heats.heat_id == expected.heat_id].iloc[0]
            assert row.tonnes == 1.42
        finally:
            warmed.store.close()
    finally:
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
