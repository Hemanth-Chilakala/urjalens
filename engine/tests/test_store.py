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


def test_message_claims_move_processing_to_done_or_release(tmp_path):
    with Store(tmp_path / "m.db") as store:
        assert store.claim_message_id("m1") and store.message_status("m1") == "processing"
        assert store.claim_message_id("m1") is False            # a retry while processing is a duplicate
        store.release_message_id("m1")                         # dispatch failed: retryable
        assert store.message_status("m1") is None and store.claim_message_id("m1")
        store.complete_message_id("m1")
        assert store.message_status("m1") == "done" and store.claim_message_id("m1") is False
        store.release_message_id("m1")                         # a done message is never released
        assert store.message_status("m1") == "done"
        # A crashed worker's claim can be taken over after the stale timeout.
        assert store.claim_message_id("m2")
        assert store.claim_message_id("m2", stale_after_s=3600) is False
        assert store.claim_message_id("m2", stale_after_s=0) is True
        assert store.claim_message_id("") is True


def test_processed_messages_migration_keeps_old_ids_done(tmp_path):
    import sqlite3
    path = tmp_path / "old.db"
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE processed_messages (message_id TEXT PRIMARY KEY, seen_at TEXT NOT NULL)")
        conn.execute("INSERT INTO processed_messages VALUES ('old', '2026-01-01T00:00:00+00:00')")
    conn.close()
    with Store(path) as store:
        assert store.message_status("old") == "done" and store.claim_message_id("old") is False


def test_plans_supersede_scope_purge_and_idempotent_approval(tmp_path):
    with Store(tmp_path / "p.db") as store:
        args = ("2026-11-30", "r1", "inputs", "2026-11-30T06:00:00+05:30")
        store.save_plan("public", "p1", *args, {"plan_id": "p1"}, computed_at="2026-11-28T20:00:00+05:30")
        store.save_plan("demo-a", "p9", *args, {"plan_id": "p9"}, computed_at="2026-11-28T20:00:00+05:30")
        assert store.get_plan("p1", ("public",))["payload"] == {"plan_id": "p1"}
        assert store.get_plan("p9", ("public",)) is None and store.get_plan("p9", ("demo-a", "public"))["scope"] == "demo-a"
        # Later clock wins; an earlier replay is superseded on arrival.
        store.save_plan("public", "p2", *args, {"plan_id": "p2"}, computed_at="2026-11-28T20:05:00+05:30")
        store.save_plan("public", "p0", *args, {"plan_id": "p0"}, computed_at="2026-11-28T10:00:00+05:30")
        assert store.get_plan("p1", ("public",))["superseded_by"] == "p2"
        assert store.get_plan("p0", ("public",))["superseded_by"] == "p2"
        assert store.get_plan("p2", ("public",))["superseded_by"] is None
        assert store.get_plan("p9", ("demo-a",))["superseded_by"] is None   # other scope untouched
        # Approval is idempotent per (scope, day); another plan replaces it.
        first, changed, replaced = store.approve_plan("demo-a", "2026-11-30", "p2", "2026-11-28T20:05:00+05:30", "Ravi")
        assert changed and replaced is None and first["approved_by"] == "Ravi"
        again, changed, _ = store.approve_plan("demo-a", "2026-11-30", "p2", "2026-11-28T20:06:00+05:30")
        assert not changed and again == first
        _, changed, replaced = store.approve_plan("demo-a", "2026-11-30", "p9", "2026-11-28T20:07:00+05:30")
        assert changed and replaced == "p2" and store.plan_approval("demo-a", "2026-11-30")["plan_id"] == "p9"
        store.reset_session("demo-a")
        assert store.get_plan("p9", ("demo-a",)) is None and store.plan_approval("demo-a", "2026-11-30") is None
        assert store.get_plan("p2", ("public",)) is not None
        # Cap and TTL purge.
        for i in range(5):
            store.save_plan("public", f"c{i}", "2026-12-01", "r1", f"k{i}", None, {}, cap=3)
        assert store.plan_count() == 3 and store.get_plan("c4", ("public",)) and store.get_plan("c0", ("public",)) is None
        store.save_plan("public", "fresh", "2026-12-02", "r1", "k", None, {}, ttl_s=0)
        assert store.plan_count() <= 1


def test_action_states_filters_in_sql_without_reading_other_sessions(tmp_path):
    with Store(tmp_path / "sql_filter.db") as store:
        target = "demo-" + "1" * 24
        other = "demo-" + "2" * 24
        prefix = f"{target}|"
        upper = prefix[:-1] + "}"
        # Confirm SQLite uses the PRIMARY KEY index range search (never a full table scan).
        plan = store._conn.execute(
            "EXPLAIN QUERY PLAN SELECT action_id, status, assignee, note, updated_at "
            "FROM actions WHERE action_id >= ? AND action_id < ? ORDER BY action_id",
            (prefix, upper),
        ).fetchall()
        details = " ".join(str(row[3]) for row in plan)
        assert "SEARCH" in details and "SCAN" not in details

        for i in range(50):
            sid = f"demo-{i:024x}"
            store.upsert_action("a:1", "done", f"u{i}", session=sid)
        store.upsert_action("a:2", "assigned", "Ravi", session=target)
        store.upsert_action("a:2", "open", "Mani", session=other)
        store.upsert_action("a:9", "done")  # unscoped plant row

        # Capture the exact SQL statements executed by action_states(target).
        statements = []
        store._conn.set_trace_callback(statements.append)
        try:
            got = store.action_states(target)
        finally:
            store._conn.set_trace_callback(None)
        assert list(got.keys()) == ["a:2"] and got["a:2"]["assignee"] == "Ravi"
        assert len(statements) == 1
        assert "action_id >= " in statements[0] and "action_id < " in statements[0]
        assert f"demo-{'2' * 24}" not in statements[0]
        # Session isolation: target never sees other or unscoped rows; reset only removes target.
        store.reset_session(target)
        assert store.action_states(target) == {}
        assert store.action_states(other)["a:2"]["assignee"] == "Mani"
        assert "a:9" in store.action_states()


def test_demo_storage_bounds_1000_sessions_and_expires_by_wall_clock(tmp_path):
    from urjalens.store import DEMO_ACTION_CAP, DEMO_MESSAGE_CAP, DEMO_META_CAP
    with Store(tmp_path / "bounded.db") as store:
        # Non-demo / system rows must survive all demo pruning.
        store.set_meta("demo_key", "keep-system")
        store.set_meta("engine.overview|v2", {"ok": True})
        store.upsert_action("plant:1", "open", session="whatsapp")
        store.log_message("in", "whatsapp|+9199", "ta", "hi")

        # Write actions, messages and bot state across 1,000 demo sessions using tight caps
        # on the final writes to confirm exact bounds, plus a full run under default caps.
        for i in range(1000):
            sid = f"demo-{i:024x}"
            store.upsert_action("f:1", "done", session=sid, cap=250)
            store.upsert_action("f:2", "assigned", "production", session=sid, cap=250)
            store.log_message("in", f"{sid}|p", "en", f"m{i}", cap=300)
            store.set_meta(f"{sid}|bot.lang.p", "ta", cap=200)
        assert store._conn.execute("SELECT COUNT(*) FROM actions WHERE action_id >= 'demo-' AND action_id < 'demo.'").fetchone()[0] == 250
        assert store._conn.execute("SELECT COUNT(*) FROM messages WHERE phone >= 'demo-' AND phone < 'demo.'").fetchone()[0] == 300
        assert store._conn.execute("SELECT COUNT(*) FROM meta WHERE key >= 'demo-' AND key < 'demo.'").fetchone()[0] == 200
        # Default caps also hold under 1,000 sessions x 3 writes each (3,000 > 2,000).
        assert DEMO_ACTION_CAP == 2000 and DEMO_MESSAGE_CAP == 2000 and DEMO_META_CAP == 2000
        for i in range(1000):
            sid = f"demo-{i:024x}"
            for j in range(3):
                store.upsert_action(f"d:{j}", "done", session=sid)
                store.log_message("in", f"{sid}|p", "en", f"x{j}")
                store.set_meta(f"{sid}|bot.k.{j}", j)
        assert store._conn.execute("SELECT COUNT(*) FROM actions WHERE action_id >= 'demo-' AND action_id < 'demo.'").fetchone()[0] <= DEMO_ACTION_CAP
        assert store._conn.execute("SELECT COUNT(*) FROM messages WHERE phone >= 'demo-' AND phone < 'demo.'").fetchone()[0] <= DEMO_MESSAGE_CAP
        assert store._conn.execute("SELECT COUNT(*) FROM meta WHERE key >= 'demo-' AND key < 'demo.'").fetchone()[0] <= DEMO_META_CAP

        # Wall-clock TTL expiry drops aged demo rows even if the simulated clock is frozen.
        old = (pd.Timestamp.now(tz="UTC") - pd.Timedelta(hours=25)).isoformat()
        with store._conn:
            store._conn.execute("INSERT INTO actions VALUES (?, 'open', NULL, NULL, ?)", ("demo-old00000000000000000000|a", old))
            store._conn.execute("INSERT INTO messages (direction, phone, lang, text, payload, created_at) VALUES ('in', ?, 'en', 'old', 'null', ?)", ("demo-old00000000000000000000|p", old))
            store._conn.execute("INSERT INTO meta (key, value, updated_at) VALUES (?, '\"ta\"', ?)", ("demo-old00000000000000000000|bot.lang.p", old))
        store.prune_demo()
        assert store.action_states("demo-old00000000000000000000") == {}
        assert store.messages("demo-old00000000000000000000|p") == []
        assert store.get_meta("demo-old00000000000000000000|bot.lang.p") is None
        # Non-demo / system rows stayed untouched.
        assert store.get_meta("demo_key") == "keep-system"
        assert store.get_meta("engine.overview|v2") == {"ok": True}
        assert "plant:1" in store.action_states("whatsapp")
        assert len(store.messages("whatsapp|+9199")) == 1


def test_meta_migration_adds_updated_at(tmp_path):
    import sqlite3
    path = tmp_path / "old_meta.db"
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        conn.execute("INSERT INTO meta VALUES ('demo_key', '\"v1\"')")
    conn.close()
    with Store(path) as store:
        assert store.get_meta("demo_key") == "v1"
        store.set_meta("demo-" + "a" * 24 + "|bot.lang.p", "hi")
        assert store.get_meta("demo-" + "a" * 24 + "|bot.lang.p") == "hi"
