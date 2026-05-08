"""SQLite persistence layer for production sessions.

The schema is created automatically on first connection. SQLite gives
us file-based persistence with zero install — fine for a single shop-floor
terminal. For multi-line / multi-writer scenarios, migrate to a
networked database (PostgreSQL or SQL Server).
"""
import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import Iterator

from .config import Config


log = logging.getLogger(__name__)


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ProductionSessions (
    SessionID       TEXT PRIMARY KEY,
    Category        TEXT NOT NULL,
    RunNo           TEXT,
    OrderNo         TEXT,
    Style           TEXT,
    ActiveDuration  TEXT NOT NULL,
    CreatedAt       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ProductionDowntime (
    DowntimeID    INTEGER PRIMARY KEY AUTOINCREMENT,
    SessionID     TEXT NOT NULL,
    StopReason    TEXT NOT NULL,
    StopDuration  TEXT NOT NULL,
    StopNotes     TEXT,
    FOREIGN KEY (SessionID) REFERENCES ProductionSessions(SessionID)
);

CREATE INDEX IF NOT EXISTS IX_Sessions_CreatedAt
    ON ProductionSessions(CreatedAt);
CREATE INDEX IF NOT EXISTS IX_Downtime_SessionID
    ON ProductionDowntime(SessionID);
"""


MAX_FIELD_LEN = 256
MAX_NOTE_LEN = 4096
MAX_STOPS = 500
REQUIRED_SESSION_KEYS = ("sessionId", "cat", "run", "order", "style", "duration", "stops")
REQUIRED_STOP_KEYS = ("reason", "duration", "note")


class InvalidSessionPayload(ValueError):
    """Raised when /sync_session receives a payload that fails validation."""


def init_db() -> None:
    db_file = Config.database_file()
    db_file.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_file) as conn:
        conn.executescript(SCHEMA_SQL)
        # WAL is sticky on the file, so set once at init. Lets a reporting
        # tool read while the terminal writes without blocking.
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(Config.database_file(), timeout=5.0)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    try:
        yield conn
    finally:
        conn.close()


def _clip(value, limit: int) -> str:
    """Coerce to str and truncate. Anything non-stringable becomes ''."""
    if value is None:
        return ""
    s = str(value)
    return s[:limit]


def validate_session(data) -> dict:
    """Validate the JSON shape from the browser and return a clipped copy.

    Raises InvalidSessionPayload on any structural problem. The caller
    decides how to surface the error (the route returns 400).
    """
    if not isinstance(data, dict):
        raise InvalidSessionPayload("payload must be a JSON object")

    missing = [k for k in REQUIRED_SESSION_KEYS if k not in data]
    if missing:
        raise InvalidSessionPayload(f"missing field(s): {', '.join(missing)}")

    stops = data["stops"]
    if not isinstance(stops, list):
        raise InvalidSessionPayload("'stops' must be a list")
    if len(stops) > MAX_STOPS:
        raise InvalidSessionPayload(f"'stops' exceeds max length of {MAX_STOPS}")

    cleaned_stops = []
    for i, stop in enumerate(stops):
        if not isinstance(stop, dict):
            raise InvalidSessionPayload(f"stops[{i}] must be an object")
        for key in REQUIRED_STOP_KEYS:
            if key not in stop:
                raise InvalidSessionPayload(f"stops[{i}] missing '{key}'")
        cleaned_stops.append({
            "reason": _clip(stop["reason"], MAX_FIELD_LEN),
            "duration": _clip(stop["duration"], MAX_FIELD_LEN),
            "note": _clip(stop["note"], MAX_NOTE_LEN),
        })

    return {
        "sessionId": _clip(data["sessionId"], MAX_FIELD_LEN),
        "cat": _clip(data["cat"], MAX_FIELD_LEN),
        "run": _clip(data["run"], MAX_FIELD_LEN),
        "order": _clip(data["order"], MAX_FIELD_LEN),
        "style": _clip(data["style"], MAX_FIELD_LEN),
        "duration": _clip(data["duration"], MAX_FIELD_LEN),
        "stops": cleaned_stops,
    }


def save_session(data: dict) -> bool:
    """Persist a completed run and its downtime events in one transaction.

    `data` must already have passed `validate_session`. Returns True on
    commit, False if any insert raises — the transaction is rolled back.
    """
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO ProductionSessions
                    (SessionID, Category, RunNo, OrderNo, Style, ActiveDuration, CreatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["sessionId"],
                    data["cat"],
                    data["run"],
                    data["order"],
                    data["style"],
                    data["duration"],
                    datetime.now().isoformat(timespec="seconds"),
                ),
            )

            for stop in data["stops"]:
                cursor.execute(
                    """
                    INSERT INTO ProductionDowntime
                        (SessionID, StopReason, StopDuration, StopNotes)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        data["sessionId"],
                        stop["reason"],
                        stop["duration"],
                        stop["note"],
                    ),
                )

            conn.commit()
            log.info("SQLite export successful for session %s", data["sessionId"])
            return True
    except sqlite3.IntegrityError as e:
        log.warning("SQLite integrity error (duplicate session?): %s", e)
        return False
    except sqlite3.Error:
        log.exception("SQLite export error")
        return False
