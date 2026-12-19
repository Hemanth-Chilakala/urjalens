"""POST /api/schedule/dispatch: optional carbon-aware solar experiment."""
import json
import pytest

FLAT = [{"start_hour": 0, "end_hour": 24, "t_co2_per_mwh": 0.675}]
SHAPED = [{"start_hour": 0, "end_hour": 6, "t_co2_per_mwh": 0.74}, {"start_hour": 6, "end_hour": 10, "t_co2_per_mwh": 0.70},
          {"start_hour": 10, "end_hour": 16, "t_co2_per_mwh": 0.58}, {"start_hour": 16, "end_hour": 18, "t_co2_per_mwh": 0.68},
          {"start_hour": 18, "end_hour": 24, "t_co2_per_mwh": 0.78}]


def ok(response):
    assert response.status_code == 200, response.text[:1000]
    value = response.json()
    json.dumps(value, allow_nan=False)
    return value


def headers(client):
    data = ok(client.post("/api/demo/session"))
    return {data["header"]: data["token"]}


def by_key(out):
    return {p["key"]: p for p in out["plans"]}


def test_presets_are_open_and_cheap(client):
    p = ok(client.get("/api/schedule/dispatch/presets"))
    flat = next(g for g in p["grid"] if g["key"] == "flat_cea")
    assert flat["windows"][0]["t_co2_per_mwh"] == pytest.approx(0.675)
    assert any("assumption" in g["kind"] for g in p["grid"])
    windows = p["configured_tariff"]["windows"]
    assert windows[0]["start_hour"] == 0 and windows[-1]["end_hour"] == 24
    assert p["assumptions"] and p["constraints"]


def test_experiment_needs_a_session(client):
    assert client.post("/api/schedule/dispatch", json={"grid_factors": FLAT}).status_code == 401


def test_without_solar_the_tariff_plan_matches_the_default_plan_cost(client):
    h = headers(client)
    before = ok(client.get("/api/schedule/tomorrow"))
    out = ok(client.post("/api/schedule/dispatch", json={"grid_factors": FLAT, "frontier_points": 0}, headers=h))
    plans = by_key(out)
    assert out["day"] == before["day"] and out["stored"] is False
    assert plans["tariff"]["energy_rs"] == pytest.approx(before["result"]["cost_rs"], abs=1e-2)
    assert plans["default"]["energy_rs"] == pytest.approx(before["result"]["cost_rs"], abs=1e-2)
    assert plans["default"]["starts"] == before["result"]["starts"]
    after = ok(client.get("/api/schedule/tomorrow"))
    assert after["plan_id"] == before["plan_id"] and after["result"] == before["result"]


def test_solar_experiment_compares_objectives_at_the_same_throughput(client):
    h = headers(client)
    body = {"solar_kwp": 200, "grid_name": "Illustrative", "grid_factors": SHAPED, "frontier_points": 2,
            "state_tariff": {"name": "My test tariff", "billing_unit": "kWh",
                             "windows": [{"start_hour": 0, "end_hour": 18, "rs_per_unit": 6.0},
                                         {"start_hour": 18, "end_hour": 24, "rs_per_unit": 9.0}]}}
    out = ok(client.post("/api/schedule/dispatch", json=body, headers=h))
    plans = by_key(out)
    assert {"tariff", "carbon", "state_tariff", "default"} <= set(plans)
    n = out["n_heats"]
    for p in plans.values():
        assert p["feasible"] and p["violations"] == [] and p["heats"] == n
        assert p["grid_import_kwh"] + p["pv_self_use_kwh"] == pytest.approx(p["base_kwh"] + p["furnace_kwh"])
        assert p["state_energy_rs"] is not None
    assert plans["carbon"]["carbon_kg"] <= plans["tariff"]["carbon_kg"] + 1e-3
    assert plans["tariff"]["energy_rs"] <= plans["carbon"]["energy_rs"] + 1e-3
    assert plans["state_tariff"]["state_energy_rs"] <= plans["tariff"]["state_energy_rs"] + 1e-3
    assert out["comparison"]["same_throughput"] is True
    assert out["state_tariff"]["user_supplied"] is True and out["solar_kwp"] == 200
    assert plans["tariff"]["pv_kwh"] > 0 and len(out["series"]) > 0
    # Identical requests come from the snapshot cache.
    again = ok(client.post("/api/schedule/dispatch", json=body, headers=h))
    assert again["solve_ms"] == out["solve_ms"]


@pytest.mark.parametrize("body", [
    {"grid_factors": [{"start_hour": 0, "end_hour": 10, "t_co2_per_mwh": 0.7},
                      {"start_hour": 11, "end_hour": 24, "t_co2_per_mwh": 0.7}]},
    {"grid_factors": [{"start_hour": 0, "end_hour": 12, "t_co2_per_mwh": 0.7}]},
    {"grid_factors": [{"start_hour": 0, "end_hour": 24, "t_co2_per_mwh": 3}]},
    {"grid_factors": []},
    {"grid_factors": FLAT, "frontier_points": 9},
    {"grid_factors": FLAT, "solar_kwp": -1},
    {"grid_factors": FLAT, "extra": 1},
    {"grid_factors": FLAT, "state_tariff": {"name": "x", "windows": [{"start_hour": 0, "end_hour": 24, "rs_per_unit": 500}]}},
    {"grid_factors": FLAT, "state_tariff": {"name": "x", "billing_unit": "MWh", "windows": [{"start_hour": 0, "end_hour": 24, "rs_per_unit": 7}]}},
    {"grid_factors": FLAT, "state_tariff": {"name": "x", "windows": [{"start_hour": 0, "end_hour": 20, "rs_per_unit": 7}]}},
])
def test_invalid_requests_are_rejected(client, body):
    assert client.post("/api/schedule/dispatch", json=body, headers=headers(client)).status_code == 422
