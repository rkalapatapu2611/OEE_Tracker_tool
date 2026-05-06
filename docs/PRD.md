# Product Requirements Document (PRD)
## Digital OEE Tool — Line 04 Production Terminal

---

### 1. Document Information

| Field | Value |
|---|---|
| Product Name | Digital OEE Tool — Line 04 Production Terminal |
| Version | 1.0 (MVP) |
| Document Status | Draft |
| Date | 2026-05-06 |
| Owner | Manufacturing Operations / Engineering |
| Stack | Python 3.x, Flask, sqlite3 (stdlib), SQLite, Tailwind CSS, HTML/JS |

---

### 2. Executive Summary

The Digital OEE Tool is a single-page, web-based production terminal that replaces paper-based or spreadsheet-based run tracking on Line 04. Operators start a production run, capture downtime events with reasons in real time, and write the completed session to a local SQLite database. The tool produces structured, queryable data that downstream OEE (Overall Equipment Effectiveness) reporting depends on — uptime, downtime categorization, run duration, and order-level traceability.

> **v1 storage choice:** SQLite was selected over a networked database because the v1 deployment is a single shop-floor terminal with a single writer. SQLite gives us zero-install, file-based persistence and trivial backups (`cp oee.db backup.db`). Migration to a networked database (PostgreSQL or SQL Server) is anticipated when the tool expands to multiple lines — only `app/database.py` needs to change.

---

### 3. Problem Statement

Today, production run data on Line 04 is captured manually. This creates three pain points:

1. **Data fidelity** — Stop reasons, durations, and order numbers are inconsistent or missing, making OEE calculations unreliable.
2. **Latency** — Run data is transcribed at end-of-shift, delaying visibility for supervisors and engineering.
3. **Auditability** — There is no enforced session ID linking a run to its specific downtime events, making root-cause analysis difficult.

The Digital OEE Tool solves these by enforcing structure at the point of capture and persisting directly to the production database.

---

### 4. Goals & Success Metrics

#### 4.1 Goals
- Capture every Line 04 production run digitally with a unique session ID.
- Record every stop event with a reason code and free-text note, linked to its parent session.
- Persist all data to SQL Server in a normalized two-table schema ready for BI consumption.
- Operate on a shop-floor terminal (touchscreen-friendly, large tap targets, high-contrast UI).

#### 4.2 Success Metrics
| Metric | Target |
|---|---|
| % of runs captured digitally | ≥ 95% within 30 days of rollout |
| Data completeness (run + order + style fields populated) | ≥ 90% |
| Time from run completion to data in SQL | < 5 seconds |
| Operator training time | < 15 minutes |

---

### 5. Users & Personas

**Primary user — Line 04 Operator**
- Starts shift, runs production, handles stops, completes orders.
- Needs: fast tap-through workflow, clear visual state (running vs. stopped), no typing where avoidable.
- Constraints: gloves, low light, occasional wet hands; minimal patience for slow UIs.

**Secondary user — Shift Supervisor / Production Engineer**
- Does not interact with the terminal directly.
- Consumes data downstream from `ProductionSessions` and `ProductionDowntime` tables in BI tools.

---

### 6. Functional Requirements

#### 6.1 Session Lifecycle
| ID | Requirement |
|---|---|
| FR-1 | The system shall generate a unique 6-character alphanumeric Session ID when the operator presses **START RUN**. |
| FR-2 | The system shall start an active-duration timer (HH:MM:SS) when the run begins. |
| FR-3 | The operator shall select a **Category** from: Pattern, Leader, Tailout, Rewash, Redry. |
| FR-4 | The operator shall enter **Run #**, **Order #**, and **Style** (free text). Missing fields default to `"N/A"`. |

#### 6.2 Downtime Capture
| ID | Requirement |
|---|---|
| FR-5 | Pressing **STOP** shall pause the active timer, mark the session "STOPPED" (visual: pulsing red badge), and capture the stop start timestamp. |
| FR-6 | The operator shall select a **Stop Reason** from: Normal Stop, Maint. Mech., Maint. Elec., Wait on Dye, Solenoids. |
| FR-7 | The operator may add free-text **Comments** describing the stop. |
| FR-8 | Pressing **RESUME** shall calculate the stop duration, append a downtime record to the in-memory session, clear the comment field, and restart the active timer. |
| FR-9 | Multiple stop/resume cycles per session shall be supported; each generates a separate downtime record. |

#### 6.3 Completion & Persistence
| ID | Requirement |
|---|---|
| FR-10 | Pressing **COMPLETE & EXPORT** shall finalize the session. If currently stopped, the active stop is closed and recorded. |
| FR-11 | The frontend shall POST a JSON payload containing the session and all stop events to `/sync_session`. |
| FR-12 | The backend shall insert one row into `ProductionSessions` and N rows into `ProductionDowntime` (one per stop), within a single transaction. |
| FR-13 | On success, the operator shall see a success alert and the page shall reload to a fresh state. |
| FR-14 | On database failure, the transaction shall rollback and the operator shall see an explicit error message; data shall not be silently lost. |

#### 6.4 UI / Visual State
| ID | Requirement |
|---|---|
| FR-15 | The header shall display a live wall-clock (HH:MM:SS, 24-hour) and DB connection indicator. |
| FR-16 | The "Downtime Capture" section shall be visually disabled (opacity + pointer-events none) until a run is started. |
| FR-17 | Status badge shall switch between green "Running" and pulsing red "STOPPED" to give at-a-glance line state. |

---

### 7. Data Model

SQLite uses dynamic typing; the types listed below are declarations
(affinity hints) rather than hard constraints.

#### 7.1 `ProductionSessions`
| Column | Type | Notes |
|---|---|---|
| SessionID | TEXT | PK; client-generated, 6-char alphanumeric |
| Category | TEXT | Pattern / Leader / Tailout / Rewash / Redry |
| RunNo | TEXT | Operator-entered |
| OrderNo | TEXT | Operator-entered |
| Style | TEXT | Operator-entered |
| ActiveDuration | TEXT | `HH:MM:SS` (excludes stopped time) |
| CreatedAt | TEXT | ISO-8601 timestamp written by the server |

#### 7.2 `ProductionDowntime`
| Column | Type | Notes |
|---|---|---|
| DowntimeID | INTEGER | PK; AUTOINCREMENT |
| SessionID | TEXT | FK → ProductionSessions.SessionID |
| StopReason | TEXT | From dropdown |
| StopDuration | TEXT | `HH:MM:SS` |
| StopNotes | TEXT | Free text; defaults to `"No note"` |

> **Note for v1.1:** Store durations as integer seconds rather than `HH:MM:SS` strings to simplify aggregation. The `sql/reports.sql` views currently parse the strings inline as a workaround.

---

### 8. Non-Functional Requirements

| Category | Requirement |
|---|---|
| Performance | Session export round-trip < 500 ms (local file write). |
| Durability | The SQLite file must survive process crashes; daily file-copy backups required (see README §Backups). |
| Security | DB file should be readable only by the service account running the app. |
| Compatibility | Tested on Chromium-based browsers running on shop-floor PCs (Windows 10/11). |
| Accessibility | Tap targets ≥ 48px; high-contrast colors; no reliance on hover states. |

---

### 9. Out of Scope (v1.0)

- Multi-line support (only Line 04).
- Authentication / per-operator login.
- Editing or deleting a session after export.
- Reporting dashboards (consumed externally via BI tools).
- Offline queue / retry on DB outage.
- Mobile/phone form factors.

---

### 10. Open Questions & Risks

1. **No offline buffer** — If the server is unreachable at completion (Flask process down, browser disconnected from terminal host), in-memory data may be lost on page reload. *Mitigation: add a localStorage queue with retry in v1.1.*
2. **Single-writer database** — SQLite is appropriate for one shop-floor terminal but does not support concurrent writers. Migrating to multi-line requires swapping `app/database.py` for a networked DB.
3. **No automatic backup** — The SQLite file is a single point of data loss. Document a daily file-copy or `.backup` job in operator runbooks.
4. **No idempotency** — Double-clicking COMPLETE could insert twice. Disable button on submit and/or make `SessionID` insert idempotent server-side.
5. **Duration as string** — `HH:MM:SS` is human-friendly but blocks SUM/AVG without inline parsing. Store seconds as INTEGER, format on read.
6. **Single Flask process, `debug=True`** — Acceptable for dev; use a production WSGI server (waitress is included via `serve.py`) for rollout.

---

### 11. Release Plan

| Phase | Scope | Exit Criteria |
|---|---|---|
| Dev | Existing code; local SQLite file | All FR-1 through FR-17 verified manually |
| Pilot | One terminal on Line 04, one shift | 50 sessions captured with no data loss |
| Rollout | All Line 04 shifts | 95% digital capture rate sustained for one week |
| v1.1 | Address open questions §10 | Offline buffer, automated backups, schema fixes |

---

### 12. Appendix — Current Code Surface

- `app/__init__.py` — App factory, calls `init_db()`.
- `app/config.py` — Resolves `DATABASE_PATH` against the project root.
- `app/database.py` — `init_db()`, `save_session()`, sqlite3 connection helper.
- `app/routes.py` — Blueprint with `GET /` and `POST /sync_session`.
- `app/templates/index.html`, `app/static/{css,js}/*` — UI assets.
- Endpoints:
  - `GET  /` — Renders the terminal UI.
  - `POST /sync_session` — Accepts session JSON, writes to SQLite, returns status.
- Frontend state (in-browser only, lost on reload until export): `currentSessionId`, `currentRunStops[]`, `activeSeconds`, `stopStartTime`.
