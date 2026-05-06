-- ============================================================
-- Digital OEE Tool - Reporting queries & views (SQLite dialect)
--
-- Durations are stored as 'HH:MM:SS' strings in v1. SQLite has no
-- stored UDFs in pure SQL, so duration parsing is inlined using
-- substr(). The PRD flags moving to integer-second columns as a
-- v1.1 cleanup item.
-- ============================================================


-- ------------------------------------------------------------
-- View: vw_SessionSummary
-- One row per run with active seconds, total downtime, and
-- OEE-style availability percentage.
-- ------------------------------------------------------------
DROP VIEW IF EXISTS vw_SessionSummary;
CREATE VIEW vw_SessionSummary AS
SELECT
    s.SessionID,
    s.Category,
    s.RunNo,
    s.OrderNo,
    s.Style,
    s.CreatedAt,
    (CAST(substr(s.ActiveDuration, 1, 2) AS INTEGER) * 3600 +
     CAST(substr(s.ActiveDuration, 4, 2) AS INTEGER) * 60   +
     CAST(substr(s.ActiveDuration, 7, 2) AS INTEGER))                 AS ActiveSeconds,
    COALESCE((
        SELECT SUM(CAST(substr(d.StopDuration, 1, 2) AS INTEGER) * 3600 +
                   CAST(substr(d.StopDuration, 4, 2) AS INTEGER) * 60   +
                   CAST(substr(d.StopDuration, 7, 2) AS INTEGER))
        FROM ProductionDowntime d
        WHERE d.SessionID = s.SessionID
    ), 0)                                                              AS DowntimeSeconds,
    COALESCE((
        SELECT COUNT(*) FROM ProductionDowntime d
        WHERE d.SessionID = s.SessionID
    ), 0)                                                              AS StopCount
FROM ProductionSessions s;


-- ------------------------------------------------------------
-- View: vw_DowntimeByReason
-- Aggregates downtime by reason for Pareto / top-N charts.
-- ------------------------------------------------------------
DROP VIEW IF EXISTS vw_DowntimeByReason;
CREATE VIEW vw_DowntimeByReason AS
SELECT
    StopReason,
    COUNT(*)                                                          AS EventCount,
    SUM(CAST(substr(StopDuration, 1, 2) AS INTEGER) * 3600 +
        CAST(substr(StopDuration, 4, 2) AS INTEGER) * 60   +
        CAST(substr(StopDuration, 7, 2) AS INTEGER))                  AS TotalDowntimeSeconds,
    AVG(CAST(substr(StopDuration, 1, 2) AS INTEGER) * 3600 +
        CAST(substr(StopDuration, 4, 2) AS INTEGER) * 60   +
        CAST(substr(StopDuration, 7, 2) AS INTEGER))                  AS AvgDowntimeSeconds
FROM ProductionDowntime
GROUP BY StopReason;


-- ------------------------------------------------------------
-- View: vw_DailyAvailability
-- Day-level rollup keyed off CreatedAt for time-series charts.
-- ------------------------------------------------------------
DROP VIEW IF EXISTS vw_DailyAvailability;
CREATE VIEW vw_DailyAvailability AS
SELECT
    date(s.CreatedAt)                                                  AS RunDate,
    COUNT(DISTINCT s.SessionID)                                        AS RunCount,
    SUM((CAST(substr(s.ActiveDuration, 1, 2) AS INTEGER) * 3600 +
         CAST(substr(s.ActiveDuration, 4, 2) AS INTEGER) * 60   +
         CAST(substr(s.ActiveDuration, 7, 2) AS INTEGER)))             AS ActiveSeconds
FROM ProductionSessions s
GROUP BY date(s.CreatedAt);


-- ============================================================
-- Ad-hoc reporting queries
-- ============================================================

-- Top 5 stop reasons in the last 7 days (Pareto)
-- SELECT StopReason, EventCount, TotalDowntimeSeconds
-- FROM vw_DowntimeByReason
-- ORDER BY TotalDowntimeSeconds DESC
-- LIMIT 5;

-- Average availability per category
-- SELECT Category,
--        AVG(100.0 * ActiveSeconds /
--            CASE WHEN (ActiveSeconds + DowntimeSeconds) = 0
--                 THEN 1 ELSE (ActiveSeconds + DowntimeSeconds) END) AS AvgAvailabilityPct,
--        COUNT(*) AS RunCount
-- FROM vw_SessionSummary
-- GROUP BY Category
-- ORDER BY AvgAvailabilityPct DESC;

-- Sessions with more than 30 min of downtime
-- SELECT * FROM vw_SessionSummary
-- WHERE DowntimeSeconds > 1800
-- ORDER BY DowntimeSeconds DESC;
