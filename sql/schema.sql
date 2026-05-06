-- Digital OEE Tool - SQLite schema
--
-- This file is run automatically on app startup via app/database.py
-- (see init_db). It is kept here as a reference for DBAs and tooling.
--
-- To apply manually:
--   sqlite3 data/oee.db < sql/schema.sql

CREATE TABLE IF NOT EXISTS ProductionSessions (
    SessionID       TEXT PRIMARY KEY,
    Category        TEXT NOT NULL,
    RunNo           TEXT,
    OrderNo         TEXT,
    Style           TEXT,
    ActiveDuration  TEXT NOT NULL,        -- 'HH:MM:SS' (v1)
    CreatedAt       TEXT NOT NULL         -- ISO-8601 timestamp
);

CREATE TABLE IF NOT EXISTS ProductionDowntime (
    DowntimeID    INTEGER PRIMARY KEY AUTOINCREMENT,
    SessionID     TEXT NOT NULL,
    StopReason    TEXT NOT NULL,
    StopDuration  TEXT NOT NULL,           -- 'HH:MM:SS' (v1)
    StopNotes     TEXT,
    FOREIGN KEY (SessionID) REFERENCES ProductionSessions(SessionID)
);

CREATE INDEX IF NOT EXISTS IX_Sessions_CreatedAt
    ON ProductionSessions(CreatedAt);

CREATE INDEX IF NOT EXISTS IX_Downtime_SessionID
    ON ProductionDowntime(SessionID);
