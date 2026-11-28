"""Disk-backed SQLite round trips, ingest, workflow and concurrent writers."""

from concurrent.futures import ThreadPoolExecutor
from time import perf_counter

import numpy as np
import pandas as pd
import pytest

from urjalens.aggregate import daily_summary
from urjalens.config import ALL_COLUMNS
from urjalens.store import Store


def test_readings_round_trip_idempotency_and_limits(tmp_path, twin):
    with Store(tmp_path / "plant.sqlite") as store:
        assert store.readings_range() is None
        assert tuple(store.read_readings().columns) == ALL_COLUMNS
        start = perf_counter()
        assert store.write_readings(twin.readings) == len(twin.readings)
        assert perf_counter() - start < 10
        assert store.readings_range() == (twin.readings.index[0], twin.readings.index[-1])
        start = perf_counter()
        first = store.read_readings(twin.readings.index[0], twin.readings.index[1440])
        assert perf_counter() - start < 0.1
        pd.testing.assert_frame_equal(first, twin.readings.iloc[:1440], check_freq=False)
        store.write_readings(twin.readings.iloc[:20])
        full = store.read_readings()
        pd.testing.assert_frame_equal(full, twin.readings, check_freq=False)
        assert len(full) == len(twin.readings)
        selected = store.read_readings(first.index[0], first.index[10], ["furnace", "incomer_kw"])
        pd.testing.assert_frame_equal(selected, first.iloc[:10][["furnace", "incomer_kw"]], check_freq=False)
        assert store._conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert store._conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_entity_tables_round_trip(tmp_path, twin, detected):
    with Store(tmp_path / "entities.sqlite") as store:
        assert store.read_table("heats").empty
        frames = {"heats": detected, "heat_log": twin.heat_log, "events": twin.events,
                  "phases": twin.phases, "daily": daily_summary(twin.readings, detected, twin.phases, twin.cfg)}
        for name, frame in frames.items():
            store.write_table(name, frame)
            pd.testing.assert_frame_equal(store.read_table(name), frame)
            store.write_table(name, frame.iloc[:2])
            pd.testing.assert_frame_equal(store.read_table(name), frame.iloc[:2])
        store.write_table("heats", detected.iloc[:0])
        pd.testing.assert_frame_equal(store.read_table("heats"), detected.iloc[:0])


def test_metadata_actions_and_messages(tmp_path):
    path = tmp_path / "workflow.sqlite"
    with Store(path) as store:
        assert store.get_meta("missing", {"fallback": True}) == {"fallback": True}
        meta = {"lang": "தமிழ்", "nullable": None, "years": [2026, 2027]}
        store.set_meta("plant", meta)
        assert store.get_meta("plant") == meta
        store.upsert_action("a", "assigned", "Siva", "Inspect leaks")
        store.upsert_action("a", "done")
        state = store.action_states()["a"]
        assert state["status"] == "done" and state["assignee"] == "Siva" and state["note"] == "Inspect leaks"
        first = store.log_message("inbound", "+9101", "ta", "வணக்கம்", {"button": "help"})
        second = store.log_message("outbound", "+9102", "en", "Hello")
        assert first < second
        assert [m["id"] for m in store.messages(limit=1)] == [second]
        assert store.messages("+9101")[0]["payload"] == {"button": "help"}
        assert store.messages("+9102")[0]["payload"] is None
    with Store(path) as store:
        assert store.get_meta("plant") == meta and store.action_states()["a"]["status"] == "done"
        assert len(store.messages()) == 2


def test_append_and_validation(tmp_path, twin):
    with Store(tmp_path / "ingest.sqlite") as store:
        frame = twin.readings.iloc[:3]
        rows = [{"ts": ts.isoformat(), **row} for ts, row in zip(frame.index, frame.to_dict("records"))]
        assert store.append_readings(rows) == 3
        pd.testing.assert_frame_equal(store.read_readings(), frame, check_freq=False)
        assert store.append_readings([{"ts": frame.index[0], "furnace": 17}]) == 1
        result = store.read_readings()
        assert result.furnace.iloc[0] == 17 and np.isnan(result.incomer_kw.iloc[0])
        assert store.append_readings([]) == 0
        for rows in ([{"furnace": 1}], [{"ts": "2026-11-02 12:00", "furnace": 1}], [{"ts": frame.index[0], "bad_channel": 1}]):
            with pytest.raises(ValueError):
                store.append_readings(rows)
        with pytest.raises(ValueError):
            store.read_table("readings")
        with pytest.raises(ValueError):
            store.read_readings(columns=["bad"])
        with pytest.raises(ValueError):
            store.upsert_action("a", "invalid")


def test_concurrent_writes_and_schema_idempotency(tmp_path, twin):
    with Store(tmp_path / "threads.sqlite") as store:
        store.init_schema()
        def write(i):
            store.write_readings(twin.readings.iloc[i * 100:(i + 1) * 100])
            store.set_meta(str(i), i)
            store.log_message("inbound", str(i), "en", "done")
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(write, range(8)))
        assert len(store.read_readings()) == 800 and len(store.messages()) == 8
        assert all(store.get_meta(str(i)) == i for i in range(8))


def test_nan_is_sql_null_and_returns_nan(tmp_path, twin):
    frame = twin.readings.iloc[:3].copy()
    frame.iloc[1, :] = np.nan
    with Store(tmp_path / "nulls.sqlite") as store:
        store.write_readings(frame)
        assert store._conn.execute("SELECT COUNT(*) FROM readings WHERE incomer_kw IS NULL").fetchone()[0] == 1
        pd.testing.assert_frame_equal(store.read_readings(), frame, check_freq=False)
        entity = pd.DataFrame({"kwh": [1., np.nan], "log_flag": ["ok", "missing_log"]})
        store.write_table("heats", entity)
        assert store._conn.execute("SELECT kwh FROM heats WHERE log_flag='missing_log'").fetchone()[0] is None
        pd.testing.assert_frame_equal(store.read_table("heats"), entity)


def test_session_scoped_actions_reset_and_message_dedup(tmp_path):
    with Store(tmp_path / "s.db") as store:
        store.upsert_action("a:1", "done", "Ravi", session="demo-aaaaaaaaaaaa")
        store.upsert_action("a:1", "assigned", "Mani", session="demo-bbbbbbbbbbbb")
        store.upsert_action("a:2", "open")
        assert store.action_states("demo-aaaaaaaaaaaa") == {"a:1": store.action_states()["demo-aaaaaaaaaaaa|a:1"]}
        assert store.action_states("demo-aaaaaaaaaaaa")["a:1"]["status"] == "done"
        assert store.action_states("demo-bbbbbbbbbbbb")["a:1"]["assignee"] == "Mani"
        store.set_meta("demo-aaaaaaaaaaaa|bot.lang.x", "ta")
        store.set_meta("demo-bbbbbbbbbbbb|bot.lang.x", "hi")
        store.log_message("in", "demo-aaaaaaaaaaaa|p", "en", "hi")
        store.log_message("in", "demo-bbbbbbbbbbbb|p", "en", "hello")
        store.reset_session("demo-aaaaaaaaaaaa")
        assert store.action_states("demo-aaaaaaaaaaaa") == {}
        assert store.action_states("demo-bbbbbbbbbbbb")["a:1"]["status"] == "assigned"
        assert "a:2" in store.action_states()
        assert store.get_meta("demo-aaaaaaaaaaaa|bot.lang.x") is None
        assert store.get_meta("demo-bbbbbbbbbbbb|bot.lang.x") == "hi"
        assert not store.messages("demo-aaaaaaaaaaaa|p") and store.messages("demo-bbbbbbbbbbbb|p")
        with pytest.raises(ValueError):
            store.upsert_action("x", "open", session="bad|session")
        assert store.claim_message_id("wamid.1") is True
        assert store.claim_message_id("wamid.1") is False
        assert store.claim_message_id("wamid.2") is True
