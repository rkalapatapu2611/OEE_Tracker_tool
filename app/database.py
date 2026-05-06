"""SQLite persistence layer for production sessions.

The schema is created automatically on first connection. SQLite gives
us file-based persistence with zero install — fine for a single shop-floor
terminal. For multi-line / multi-writer scenarios, migrate to a
networked database (PostgreSQL or SQL Server).
"""
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import Iterator

from .config import Config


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


def init_db() -> None:
    db_file = Config.database_file()
    db_file.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_file) as conn:
        conn.executescript(SCHEMA_SQL)


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(Config.database_file())
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
    finally:
        conn.close()


def save_session(data: dict) -> bool:
    """Persist a completed run and its downtime events in one transaction.

    Returns True on commit, False if any insert raises — in which case
    the transaction is rolled back.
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
            print(f"SQLite export successful for session {data['sessionId']}")
            return True
    except sqlite3.Error as e:
        print(f"SQLite export error: {e}")
        return False
