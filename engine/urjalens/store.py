"""SQLite prototype store; production targets a TimescaleDB hypertable with the
same wide timestamp/channel columns. All public writes are lock-protected.
"""

from __future__ import annotations

from datetime import date, datetime
import json
import os
import sqlite3
import threading

import numpy as np
import pandas as pd

from .config import ALL_COLUMNS, DEFAULT

ENTITY_TABLES = frozenset(("heats", "heat_log", "events", "phases", "daily"))
ACTION_STATUSES = frozenset(("open", "assigned", "done", "dismissed"))
# Assumption: bounded batches keep the ingest lock responsive on modest gateways.
WRITE_CHUNK_ROWS = 10_000
# Assumptions: a webhook dispatch that has not finished in 5 minutes crashed;
# stored plans live 3 days (wall clock) and at most 2,000 are kept.
MESSAGE_CLAIM_STALE_S = 300.0
PLAN_TTL_S = 3 * 86400.0
PLAN_CAP = 2000
# Assumptions: public demo visitor state (sessions prefixed "demo-") expires by
# wall-clock time and stays bounded across all visitors and within any one session.
DEMO_PREFIX = "demo-"
DEMO_UPPER = "demo."  # chr(ord("-") + 1): half-open range matches "demo-*" only
DEMO_TTL_S = 24 * 3600.0
DEMO_ACTION_CAP = 2000
DEMO_MESSAGE_CAP = 2000
DEMO_MESSAGES_PER_PHONE = 100
DEMO_MESSAGES_PER_SESSION = 200
DEMO_META_CAP = 2000
DEMO_META_PER_SESSION = 200


def _prefix_upper(prefix: str) -> str:
    """Exclusive upper bound for an indexed SQL prefix range ``col >= prefix AND col < upper``."""
    return prefix[:-1] + chr(ord(prefix[-1]) + 1)


def session_key(session: str | None, key: str) -> str:
    """Prefix a store key with its demo session: ``"{session}|{key}"``."""
    if session is None:
        return key
    if not isinstance(session, str) or not session or "|" in session:
        raise ValueError("Invalid session id")
    return f"{session}|{key}"


def _identifier(name: str) -> str:
    if not isinstance(name, str) or not name or "\x00" in name:
        raise ValueError("Invalid SQL identifier")
    return '"' + name.replace('"', '""') + '"'


def _epoch(value) -> int:
    timestamp = pd.Timestamp(value)
    if pd.isna(timestamp) or timestamp.tzinfo is None:
        raise ValueError("Reading timestamps must be timezone-aware")
    seconds = timestamp.timestamp()
    if seconds != int(seconds):
        raise ValueError("Reading timestamps must have whole-second precision")
    return int(seconds)


def _sql_value(value):
    if value is None or pd.isna(value):
        return None
    if isinstance(value, (pd.Timestamp, datetime, date)):
        return value.isoformat()
    return value.item() if isinstance(value, np.generic) else value


class Store:
    """A WAL connection shared safely by API worker threads; timestamps are UTC seconds."""

    def __init__(self, path: str | os.PathLike) -> None:
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(os.fspath(path), check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.execute("PRAGMA busy_timeout=5000")
        self.init_schema()

    def close(self) -> None:
        """Close the connection once users of this store have finished."""
        with self._lock:
            self._conn.close()

    def __enter__(self) -> Store:
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def init_schema(self) -> None:
        """Create internal tables idempotently."""
        channels = ", ".join(f"{_identifier(c)} REAL" for c in ALL_COLUMNS)
        statements = [f"CREATE TABLE IF NOT EXISTS readings (ts INTEGER PRIMARY KEY, {channels})",
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '')",
            "CREATE TABLE IF NOT EXISTS entity_schema (name TEXT PRIMARY KEY, schema_json TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS actions (action_id TEXT PRIMARY KEY, status TEXT NOT NULL, assignee TEXT, note TEXT, updated_at TEXT NOT NULL)",
            "CREATE INDEX IF NOT EXISTS actions_updated_at ON actions(updated_at)",
            "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, direction TEXT NOT NULL, phone TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, payload TEXT, created_at TEXT NOT NULL)",
            "CREATE INDEX IF NOT EXISTS messages_phone_id ON messages(phone, id)",
            "CREATE INDEX IF NOT EXISTS messages_created_at ON messages(created_at)",
            "CREATE TABLE IF NOT EXISTS processed_messages (message_id TEXT PRIMARY KEY, seen_at TEXT NOT NULL)",
            # Plans are stored per visibility scope ("public" or one demo session).
            "CREATE TABLE IF NOT EXISTS plans (scope TEXT NOT NULL, plan_id TEXT NOT NULL, day TEXT NOT NULL, revision TEXT NOT NULL, "
            "input_key TEXT NOT NULL, expires_at TEXT, superseded_by TEXT, created_at TEXT NOT NULL, payload TEXT NOT NULL, "
            "computed_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (scope, plan_id))",
            "CREATE INDEX IF NOT EXISTS plans_inputs ON plans(scope, day, input_key)",
            "CREATE INDEX IF NOT EXISTS plans_created ON plans(created_at)",
            "CREATE TABLE IF NOT EXISTS plan_approvals (scope TEXT NOT NULL, day TEXT NOT NULL, plan_id TEXT NOT NULL, "
            "approved_at TEXT NOT NULL, approved_by TEXT, PRIMARY KEY (scope, day))"]
        with self._lock, self._conn:
            for sql in statements:
                self._conn.execute(sql)
            columns = {row[1] for row in self._conn.execute("PRAGMA table_info(processed_messages)")}
            if "status" not in columns:
                # Older stores: every recorded id was already fully processed.
                self._conn.execute("ALTER TABLE processed_messages ADD COLUMN status TEXT NOT NULL DEFAULT 'done'")
            if "computed_at" not in {row[1] for row in self._conn.execute("PRAGMA table_info(plans)")}:
                self._conn.execute("ALTER TABLE plans ADD COLUMN computed_at TEXT NOT NULL DEFAULT ''")
            if "updated_at" not in {row[1] for row in self._conn.execute("PRAGMA table_info(meta)")}:
                self._conn.execute("ALTER TABLE meta ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''")
            self._conn.execute("CREATE INDEX IF NOT EXISTS meta_updated_at ON meta(updated_at)")

    def write_readings(self, df: pd.DataFrame) -> int:
        """Bulk upsert a wide frame; require aware, whole-second timestamps."""
        if not isinstance(df.index, pd.DatetimeIndex) or df.index.tz is None:
            raise ValueError("Readings need a timezone-aware DatetimeIndex")
        unknown = set(df.columns) - set(ALL_COLUMNS)
        if unknown:
            raise ValueError(f"Unknown channels: {sorted(unknown)}")
        if df.empty:
            return 0
        values = df.reindex(columns=ALL_COLUMNS).to_numpy(dtype=float, na_value=np.nan)
        if np.isinf(values).any():
            raise ValueError("Infinite readings are invalid")
        missing = np.isnan(values)
        values = values.astype(object)
        values[missing] = None
        seconds = df.index.as_unit("s")
        if not df.index.equals(seconds):
            raise ValueError("Reading timestamps must have whole-second precision")
        epochs = seconds.asi8
        sql = f"INSERT OR REPLACE INTO readings VALUES ({','.join('?' for _ in range(len(ALL_COLUMNS) + 1))})"
        with self._lock, self._conn:
            for a in range(0, len(df), WRITE_CHUNK_ROWS):
                rows = ((int(ts), *row) for ts, row in zip(epochs[a:a + WRITE_CHUNK_ROWS], values[a:a + WRITE_CHUNK_ROWS].tolist()))
                self._conn.executemany(sql, rows)
        return len(df)

    def append_readings(self, rows: list[dict]) -> int:
        """Ingest JSON batches; absent channel values round-trip as NaN."""
        if not rows:
            return 0
        frame = pd.DataFrame(rows)
        if "ts" not in frame:
            raise ValueError("Each reading needs ts")
        stamps = [_epoch(value) for value in frame.pop("ts")]
        frame.index = pd.to_datetime(stamps, unit="s", utc=True).tz_convert(DEFAULT.plant.timezone)
        return self.write_readings(frame)

    def read_readings(self, start=None, end=None, columns=None) -> pd.DataFrame:
        """Read [start, end) as local-time, wide float64 data in requested order."""
        columns = list(ALL_COLUMNS if columns is None else columns)
        if len(set(columns)) != len(columns) or set(columns) - set(ALL_COLUMNS):
            raise ValueError("Unknown or duplicate channel selection")
        predicates, args = [], []
        for value, operator in ((start, ">="), (end, "<")):
            if value is not None:
                stamp = pd.Timestamp(value)
                if pd.isna(stamp) or stamp.tzinfo is None:
                    raise ValueError("Query timestamps must be timezone-aware")
                predicates.append(f"ts {operator} ?")
                args.append(stamp.timestamp())
        selection = ",".join(["ts"] + [_identifier(c) for c in columns])
        where = " WHERE " + " AND ".join(predicates) if predicates else ""
        with self._lock:
            rows = self._conn.execute(f"SELECT {selection} FROM readings{where} ORDER BY ts", args).fetchall()
        frame = pd.DataFrame.from_records(rows, columns=["ts"] + columns)
        index = pd.DatetimeIndex(pd.to_datetime(frame.pop("ts"), unit="s", utc=True)).tz_convert(DEFAULT.plant.timezone).as_unit("us")
        frame.index = index.rename("ts")
        return frame.astype({c: "float64" for c in columns})

    def readings_range(self) -> tuple[pd.Timestamp, pd.Timestamp] | None:
        """Return first and last stored timestamps (inclusive), or None."""
        with self._lock:
            lo, hi = self._conn.execute("SELECT MIN(ts), MAX(ts) FROM readings").fetchone()
        if lo is None:
            return None
        return tuple(pd.Timestamp(v, unit="s", tz="UTC").tz_convert(DEFAULT.plant.timezone) for v in (lo, hi))

    def write_table(self, name: str, df: pd.DataFrame) -> None:
        """Replace an entity table atomically, preserving dates, dtypes and timezone."""
        if name not in ENTITY_TABLES:
            raise ValueError(f"Unsupported entity table: {name}")
        if not df.columns.is_unique or not len(df.columns):
            raise ValueError("Entity columns must be nonempty and unique")
        schema = []
        for col in df.columns:
            series = df[col]
            first = next((v for v in series if not pd.isna(v)), None)
            kind = "date" if isinstance(first, date) and not isinstance(first, datetime) else "plain"
            if isinstance(series.dtype, pd.DatetimeTZDtype):
                kind = "datetime"
            schema.append({"name": col, "dtype": str(series.dtype), "kind": kind,
                           "tz": str(series.dt.tz) if kind == "datetime" else None})
        index = {"name": df.index.name, "values": [_sql_value(v) for v in df.index], "dtype": str(df.index.dtype)}
        if isinstance(df.index, pd.RangeIndex):
            index["range"] = [df.index.start, df.index.stop, df.index.step]
        payload = json.dumps({"columns": schema, "index": index}, ensure_ascii=False)
        definitions = ",".join(_identifier(c) for c in df.columns)
        marks = ",".join("?" for _ in df.columns)
        with self._lock, self._conn:
            # Explicit BEGIN makes DDL and metadata replacement one transaction.
            self._conn.execute("BEGIN")
            self._conn.execute(f"DROP TABLE IF EXISTS {_identifier(name)}")
            self._conn.execute(f"CREATE TABLE {_identifier(name)} ({definitions})")
            self._conn.executemany(f"INSERT INTO {_identifier(name)} VALUES ({marks})",
                                  (tuple(_sql_value(v) for v in row) for row in df.itertuples(index=False, name=None)))
            self._conn.execute("INSERT OR REPLACE INTO entity_schema VALUES (?, ?)", (name, payload))

    def read_table(self, name: str) -> pd.DataFrame:
        """Read an entity frame; an unwritten table returns an empty frame."""
        if name not in ENTITY_TABLES:
            raise ValueError(f"Unsupported entity table: {name}")
        with self._lock:
            row = self._conn.execute("SELECT schema_json FROM entity_schema WHERE name=?", (name,)).fetchone()
            if row is None:
                return pd.DataFrame()
            schema = json.loads(row[0])
            rows = self._conn.execute(f"SELECT * FROM {_identifier(name)} ORDER BY rowid").fetchall()
        frame = pd.DataFrame(rows, columns=[c["name"] for c in schema["columns"]], dtype=object)
        for col in schema["columns"]:
            name = col["name"]
            if col["kind"] == "date":
                frame[name] = frame[name].map(lambda v: date.fromisoformat(v) if v else None).astype(object)
            elif col["kind"] == "datetime":
                frame[name] = pd.to_datetime(frame[name], utc=True, format="ISO8601").dt.tz_convert(col["tz"]).astype(col["dtype"])
            elif col["dtype"].startswith("datetime64"):
                frame[name] = pd.to_datetime(frame[name], format="ISO8601").astype(col["dtype"])
            else:
                frame[name] = frame[name].astype(col["dtype"])
        index = schema["index"]
        if "range" in index:
            frame.index = pd.RangeIndex(*index["range"], name=index["name"])
        else:
            frame.index = pd.Index(index["values"], dtype=index["dtype"], name=index["name"])
        return frame

    def _prune_demo_actions(self, now: pd.Timestamp, ttl_s: float, cap: int) -> None:
        cutoff = (now - pd.Timedelta(seconds=ttl_s)).isoformat()
        self._conn.execute("DELETE FROM actions WHERE action_id >= ? AND action_id < ? AND updated_at < ?",
                           (DEMO_PREFIX, DEMO_UPPER, cutoff))
        count = self._conn.execute("SELECT COUNT(*) FROM actions WHERE action_id >= ? AND action_id < ?",
                                   (DEMO_PREFIX, DEMO_UPPER)).fetchone()[0]
        if count > cap:
            self._conn.execute(
                "DELETE FROM actions WHERE action_id IN ("
                "SELECT action_id FROM actions WHERE action_id >= ? AND action_id < ? "
                "ORDER BY updated_at DESC, action_id DESC LIMIT -1 OFFSET ?)",
                (DEMO_PREFIX, DEMO_UPPER, cap),
            )

    def _prune_demo_messages(self, now: pd.Timestamp, ttl_s: float, cap: int,
                             phone: str | None = None,
                             per_phone_cap: int = DEMO_MESSAGES_PER_PHONE,
                             per_session_cap: int = DEMO_MESSAGES_PER_SESSION) -> None:
        cutoff = (now - pd.Timedelta(seconds=ttl_s)).isoformat()
        self._conn.execute("DELETE FROM messages WHERE phone >= ? AND phone < ? AND created_at < ?",
                           (DEMO_PREFIX, DEMO_UPPER, cutoff))
        if phone and phone.startswith(DEMO_PREFIX):
            pcount = self._conn.execute("SELECT COUNT(*) FROM messages WHERE phone=?", (phone,)).fetchone()[0]
            if pcount > per_phone_cap:
                self._conn.execute(
                    "DELETE FROM messages WHERE id IN ("
                    "SELECT id FROM messages WHERE phone=? ORDER BY id DESC LIMIT -1 OFFSET ?)",
                    (phone, per_phone_cap),
                )
            if "|" in phone:
                sprefix = phone.split("|", 1)[0] + "|"
                supper = _prefix_upper(sprefix)
                scount = self._conn.execute("SELECT COUNT(*) FROM messages WHERE phone >= ? AND phone < ?",
                                            (sprefix, supper)).fetchone()[0]
                if scount > per_session_cap:
                    self._conn.execute(
                        "DELETE FROM messages WHERE id IN ("
                        "SELECT id FROM messages WHERE phone >= ? AND phone < ? ORDER BY id DESC LIMIT -1 OFFSET ?)",
                        (sprefix, supper, per_session_cap),
                    )
        count = self._conn.execute("SELECT COUNT(*) FROM messages WHERE phone >= ? AND phone < ?",
                                   (DEMO_PREFIX, DEMO_UPPER)).fetchone()[0]
        if count > cap:
            self._conn.execute(
                "DELETE FROM messages WHERE id IN ("
                "SELECT id FROM messages WHERE phone >= ? AND phone < ? "
                "ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)",
                (DEMO_PREFIX, DEMO_UPPER, cap),
            )

    def _prune_demo_meta(self, now: pd.Timestamp, ttl_s: float, cap: int,
                         key: str | None = None,
                         per_session_cap: int = DEMO_META_PER_SESSION) -> None:
        cutoff = (now - pd.Timedelta(seconds=ttl_s)).isoformat()
        self._conn.execute("DELETE FROM meta WHERE key >= ? AND key < ? AND updated_at != '' AND updated_at < ?",
                           (DEMO_PREFIX, DEMO_UPPER, cutoff))
        if key and key.startswith(DEMO_PREFIX) and "|" in key:
            sprefix = key.split("|", 1)[0] + "|"
            supper = _prefix_upper(sprefix)
            scount = self._conn.execute("SELECT COUNT(*) FROM meta WHERE key >= ? AND key < ?",
                                        (sprefix, supper)).fetchone()[0]
            if scount > per_session_cap:
                self._conn.execute(
                    "DELETE FROM meta WHERE key IN ("
                    "SELECT key FROM meta WHERE key >= ? AND key < ? ORDER BY updated_at DESC, key DESC LIMIT -1 OFFSET ?)",
                    (sprefix, supper, per_session_cap),
                )
        count = self._conn.execute("SELECT COUNT(*) FROM meta WHERE key >= ? AND key < ?",
                                   (DEMO_PREFIX, DEMO_UPPER)).fetchone()[0]
        if count > cap:
            self._conn.execute(
                "DELETE FROM meta WHERE key IN ("
                "SELECT key FROM meta WHERE key >= ? AND key < ? "
                "ORDER BY updated_at DESC, key DESC LIMIT -1 OFFSET ?)",
                (DEMO_PREFIX, DEMO_UPPER, cap),
            )

    def prune_demo(self, ttl_s: float = DEMO_TTL_S, action_cap: int = DEMO_ACTION_CAP,
                   message_cap: int = DEMO_MESSAGE_CAP, meta_cap: int = DEMO_META_CAP) -> None:
        """Expire old public-demo rows (wall-clock age) and enforce row limits across demo tables."""
        now = pd.Timestamp.now(tz="UTC")
        with self._lock, self._conn:
            self._prune_demo_actions(now, ttl_s, action_cap)
            self._prune_demo_messages(now, ttl_s, message_cap)
            self._prune_demo_meta(now, ttl_s, meta_cap)

    def set_meta(self, key: str, value, *, ttl_s: float = DEMO_TTL_S, cap: int = DEMO_META_CAP,
                 per_session_cap: int = DEMO_META_PER_SESSION) -> None:
        """Upsert a JSON metadata value; demo session bot state stays age- and row-bounded."""
        encoded = json.dumps(value, ensure_ascii=False, allow_nan=False)
        now = pd.Timestamp.now(tz="UTC")
        with self._lock, self._conn:
            self._conn.execute("INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES (?, ?, ?)",
                               (key, encoded, now.isoformat()))
            if key.startswith(DEMO_PREFIX):
                self._prune_demo_meta(now, ttl_s, cap, key=key, per_session_cap=per_session_cap)

    def get_meta(self, key: str, default=None):
        with self._lock:
            row = self._conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def upsert_action(self, action_id: str, status: str, assignee: str | None = None,
                      note: str | None = None, session: str | None = None, *,
                      ttl_s: float = DEMO_TTL_S, cap: int = DEMO_ACTION_CAP) -> None:
        """Update workflow state; omitted assignee/note preserve previous values.

        With ``session`` the state is stored under ``"{session}|{action_id}"``.
        Demo sessions (``demo-*``) are pruned by wall-clock age and row cap.
        """
        if status not in ACTION_STATUSES:
            raise ValueError(f"Invalid action status: {status}")
        key = session_key(session, action_id)
        now = pd.Timestamp.now(tz="UTC")
        with self._lock, self._conn:
            self._conn.execute("""INSERT INTO actions VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(action_id) DO UPDATE SET status=excluded.status,
                assignee=COALESCE(excluded.assignee, actions.assignee),
                note=COALESCE(excluded.note, actions.note), updated_at=excluded.updated_at""",
                (key, status, assignee, note, now.isoformat()))
            if key.startswith(DEMO_PREFIX):
                self._prune_demo_actions(now, ttl_s, cap)

    def action_states(self, session: str | None = None) -> dict[str, dict]:
        """All states (raw keys), or one session's states filtered in SQL via the PK index."""
        with self._lock:
            if session is None:
                rows = self._conn.execute("SELECT action_id, status, assignee, note, updated_at FROM actions ORDER BY action_id").fetchall()
                return {row[0]: dict(zip(("status", "assignee", "note", "updated_at"), row[1:])) for row in rows}
            prefix = session_key(session, "")
            upper = _prefix_upper(prefix)
            rows = self._conn.execute(
                "SELECT action_id, status, assignee, note, updated_at FROM actions WHERE action_id >= ? AND action_id < ? ORDER BY action_id",
                (prefix, upper),
            ).fetchall()
        return {row[0][len(prefix):]: dict(zip(("status", "assignee", "note", "updated_at"), row[1:])) for row in rows}

    def claim_message_id(self, message_id: str, stale_after_s: float = MESSAGE_CLAIM_STALE_S) -> bool:
        """Claim a provider message ID for processing; False when it is done or in progress.

        A claim moves ``processing`` -> ``done`` only through ``complete_message_id``;
        ``release_message_id`` drops a failed claim so the provider's retry is handled.
        A ``processing`` claim older than ``stale_after_s`` (a crashed worker) can be reclaimed.
        """
        if not isinstance(message_id, str) or not message_id:
            return True
        now = pd.Timestamp.now(tz="UTC")
        with self._lock, self._conn:
            cursor = self._conn.execute("INSERT OR IGNORE INTO processed_messages (message_id, seen_at, status) VALUES (?, ?, 'processing')",
                                        (message_id, now.isoformat()))
            if cursor.rowcount == 1:
                return True
            stale = (now - pd.Timedelta(seconds=stale_after_s)).isoformat()
            cursor = self._conn.execute("UPDATE processed_messages SET seen_at=? WHERE message_id=? AND status='processing' AND seen_at < ?",
                                        (now.isoformat(), message_id, stale))
            return cursor.rowcount == 1

    def complete_message_id(self, message_id: str) -> None:
        """Mark a claimed message ID as fully dispatched."""
        if isinstance(message_id, str) and message_id:
            with self._lock, self._conn:
                self._conn.execute("UPDATE processed_messages SET status='done', seen_at=? WHERE message_id=?",
                                   (pd.Timestamp.now(tz="UTC").isoformat(), message_id))

    def release_message_id(self, message_id: str) -> None:
        """Forget an unfinished claim after a failed dispatch, so a retry is processed."""
        if isinstance(message_id, str) and message_id:
            with self._lock, self._conn:
                self._conn.execute("DELETE FROM processed_messages WHERE message_id=? AND status='processing'", (message_id,))

    def message_status(self, message_id: str) -> str | None:
        with self._lock:
            row = self._conn.execute("SELECT status FROM processed_messages WHERE message_id=?", (message_id,)).fetchone()
        return row[0] if row else None

    # ------------------------------------------------------------ plans

    def save_plan(self, scope: str, plan_id: str, day: str, revision: str, input_key: str,
                  expires_at: str | None, payload: dict, computed_at=None,
                  ttl_s: float = PLAN_TTL_S, cap: int = PLAN_CAP) -> None:
        """Store an exact plan with the clock instant it was computed at.

        Among plans with the same scope, day and input key, the one computed at the
        latest instant (ties: stored last) is current; the others are marked
        superseded by it. A replay at an earlier instant therefore never supersedes
        a newer plan. Plans stored more than ``ttl_s`` ago (wall clock) are purged,
        and at most ``cap`` are kept.
        """
        now = pd.Timestamp.now(tz="UTC")
        computed = pd.Timestamp(computed_at if computed_at is not None else now).tz_convert("UTC").isoformat()
        encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        with self._lock, self._conn:
            self._conn.execute("""INSERT INTO plans (scope, plan_id, day, revision, input_key, expires_at, superseded_by, created_at, payload, computed_at)
                VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
                ON CONFLICT(scope, plan_id) DO UPDATE SET created_at=excluded.created_at,
                computed_at=MAX(plans.computed_at, excluded.computed_at)""",
                (scope, plan_id, day, revision, input_key, expires_at, now.isoformat(), encoded, computed))
            current = self._conn.execute("SELECT plan_id FROM plans WHERE scope=? AND day=? AND input_key=? ORDER BY computed_at DESC, created_at DESC, rowid DESC LIMIT 1",
                                         (scope, day, input_key)).fetchone()[0]
            self._conn.execute("UPDATE plans SET superseded_by = CASE WHEN plan_id = ? THEN NULL ELSE ? END WHERE scope=? AND day=? AND input_key=?",
                               (current, current, scope, day, input_key))
            self._conn.execute("DELETE FROM plans WHERE created_at < ?", ((now - pd.Timedelta(seconds=ttl_s)).isoformat(),))
            self._conn.execute("DELETE FROM plans WHERE rowid NOT IN (SELECT rowid FROM plans ORDER BY created_at DESC, rowid DESC LIMIT ?)", (cap,))

    def get_plan(self, plan_id: str, scopes: tuple[str, ...]) -> dict | None:
        """The stored plan visible in one of ``scopes`` (first match wins), or None."""
        with self._lock:
            for scope in scopes:
                row = self._conn.execute("SELECT scope, plan_id, day, revision, input_key, expires_at, superseded_by, created_at, payload "
                                         "FROM plans WHERE scope=? AND plan_id=?", (scope, plan_id)).fetchone()
                if row:
                    keys = ("scope", "plan_id", "day", "revision", "input_key", "expires_at", "superseded_by", "created_at")
                    return {**dict(zip(keys, row[:8])), "payload": json.loads(row[8])}
        return None

    def plan_count(self) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM plans").fetchone()[0])

    def approve_plan(self, scope: str, day: str, plan_id: str, approved_at: str,
                     approved_by: str | None = None) -> tuple[dict, bool, str | None]:
        """Idempotent approval for one day in one scope.

        Returns ``(approval, changed, replaced_plan_id)``. Approving the plan that is
        already approved changes nothing; approving another plan replaces it.
        """
        with self._lock, self._conn:
            row = self._conn.execute("SELECT plan_id, approved_at, approved_by FROM plan_approvals WHERE scope=? AND day=?", (scope, day)).fetchone()
            if row and row[0] == plan_id:
                return dict(scope=scope, day=day, plan_id=row[0], approved_at=row[1], approved_by=row[2]), False, None
            self._conn.execute("INSERT OR REPLACE INTO plan_approvals VALUES (?, ?, ?, ?, ?)", (scope, day, plan_id, approved_at, approved_by))
            self._conn.execute("DELETE FROM plan_approvals WHERE rowid NOT IN (SELECT rowid FROM plan_approvals ORDER BY approved_at DESC, rowid DESC LIMIT ?)", (PLAN_CAP,))
        return dict(scope=scope, day=day, plan_id=plan_id, approved_at=approved_at, approved_by=approved_by), True, row[0] if row else None

    def plan_approval(self, scope: str, day: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT plan_id, approved_at, approved_by FROM plan_approvals WHERE scope=? AND day=?", (scope, day)).fetchone()
        return dict(scope=scope, day=day, plan_id=row[0], approved_at=row[1], approved_by=row[2]) if row else None

    def reset_session(self, session: str) -> None:
        """Delete one session's action states, messages, bot memory, plans and approvals."""
        prefix = session_key(session, "")
        upper = _prefix_upper(prefix)
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM actions WHERE action_id >= ? AND action_id < ?", (prefix, upper))
            self._conn.execute("DELETE FROM messages WHERE phone >= ? AND phone < ?", (prefix, upper))
            self._conn.execute("DELETE FROM meta WHERE key >= ? AND key < ?", (prefix, upper))
            self._conn.execute("DELETE FROM plans WHERE scope = ?", (session,))
            self._conn.execute("DELETE FROM plan_approvals WHERE scope = ?", (session,))

    def log_message(self, direction: str, phone: str, lang: str, text: str,
                    payload: dict | None = None, *, ttl_s: float = DEMO_TTL_S,
                    cap: int = DEMO_MESSAGE_CAP,
                    per_phone_cap: int = DEMO_MESSAGES_PER_PHONE,
                    per_session_cap: int = DEMO_MESSAGES_PER_SESSION) -> int:
        now = pd.Timestamp.now(tz="UTC")
        with self._lock, self._conn:
            cursor = self._conn.execute("INSERT INTO messages(direction, phone, lang, text, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (direction, phone, lang, text, json.dumps(payload, ensure_ascii=False), now.isoformat()))
            rowid = int(cursor.lastrowid)
            if phone.startswith(DEMO_PREFIX):
                self._prune_demo_messages(now, ttl_s, cap, phone=phone,
                                          per_phone_cap=per_phone_cap, per_session_cap=per_session_cap)
            return rowid

    def messages(self, phone: str | None = None, limit: int = 100) -> list[dict]:
        """Most recent messages first, optionally restricted to one phone."""
        if limit < 0:
            raise ValueError("limit must be nonnegative")
        where = " WHERE phone=?" if phone is not None else ""
        args = (phone, limit) if phone is not None else (limit,)
        with self._lock:
            rows = self._conn.execute(f"SELECT id, direction, phone, lang, text, payload, created_at FROM messages{where} ORDER BY id DESC LIMIT ?", args).fetchall()
        return [dict(zip(("id", "direction", "phone", "lang", "text", "payload", "created_at"),
                         (*row[:5], json.loads(row[5]), row[6]))) for row in rows]
