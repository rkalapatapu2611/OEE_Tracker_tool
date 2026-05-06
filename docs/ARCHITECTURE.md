# Architecture Document
## Digital OEE Tool — Line 04 Production Terminal

---

### 1. Document Information

| Field | Value |
|---|---|
| Version | 1.1 |
| Date | 2026-05-06 |
| Status | Current implementation (Flask package + SQLite) |
| Companion docs | `PRD.md` |

---

### 2. Architectural Overview

The Digital OEE Tool is a **two-tier client-server web application** running on the plant LAN:

- **Tier 1 — Browser client** (HTML/JS/Tailwind) renders the operator terminal UI, holds in-flight session state in JavaScript memory, and POSTs completed sessions as JSON.
- **Tier 2 — Flask server** (Python) serves the UI, validates the payload, and persists to a local SQLite file via the stdlib `sqlite3` module — one transaction per session.

There is no separate database server, no driver install, no message broker, and no caching layer. The architecture is intentionally minimal for v1: one shop-floor terminal, one Flask process, one SQLite file.

```
┌─────────────────────┐       HTTP/JSON        ┌──────────────────┐    sqlite3     ┌─────────────────┐
│  Shop-Floor Browser │ ─────────────────────▶ │   Flask Server   │ ──────────────▶│  SQLite file    │
│  (Operator UI)      │ ◀───────────────────── │   (app/...)      │ ◀──────────────│  (data/oee.db)  │
└─────────────────────┘    {status, message}   └──────────────────┘  commit/rollback└─────────────────┘
       │
       │  In-memory state:
       │   currentSessionId
       │   currentRunStops[]
       │   activeSeconds
       │   stopStartTime
       ▼
   (lost on reload
    until exported)
```

---

### 3. Component Breakdown

#### 3.1 Frontend (Browser, single HTML page)

| Component | Responsibility |
|---|---|
| **Header bar** | Live wall-clock, DB status indicator, branding. |
| **Start section** | START button, session ID display, category dropdown, run/order/style inputs, active-duration timer. |
| **Stop section** | STOP / RESUME / COMPLETE buttons, stop reason dropdown, comments textarea. |
| **State machine (JS)** | Tracks `isRunning`, `isStopped`, manages `setInterval` timer, builds the export payload. |
| **Export client** | `fetch('/sync_session', POST, JSON)` and result handling. |

**Key state variables** (held only in browser memory):

```javascript
isRunning, isStopped       // booleans driving UI state
currentSessionId           // 6-char ID generated client-side
activeSeconds              // running counter (excludes stop time)
timerInterval              // setInterval handle
currentRunStops[]          // array of {reason, note, duration}
stopStartTime              // Date object captured on STOP
```

**State transitions:**

```
  IDLE ──START──▶ RUNNING ──STOP──▶ STOPPED ──RESUME──▶ RUNNING
                     │                  │
                     │                  └──COMPLETE──▶ EXPORT ──▶ reload
                     └─────────────────────COMPLETE──▶ EXPORT ──▶ reload
```

#### 3.2 Backend (Flask package `app/`)

| Module | Responsibility |
|---|---|
| `app/__init__.py` | `create_app()` factory. Calls `init_db()` so the SQLite schema exists before the first request. |
| `app/config.py` | Resolves `DATABASE_PATH` from env (default `data/oee.db`, relative paths resolved against project root). |
| `app/database.py` | `init_db()`, `get_connection()`, `save_session(data)`. Schema is auto-applied via `executescript`. |
| `app/routes.py` | `GET /` and `POST /sync_session`. |

#### 3.3 Database (SQLite, embedded)

A single file holds two tables, parent-child by `SessionID`:

```
ProductionSessions (1) ──┐
                         │ SessionID
                         ▼
ProductionDowntime (N)
```

See `PRD.md` §7 for column definitions. SQLite is dynamically typed; declarations are affinity hints rather than constraints.

---

### 4. Request / Data Flow

#### 4.1 Page load
```
Browser ──GET / ──▶ Flask ──▶ render_template('index.html') ──▶ Browser
```

#### 4.2 Operator workflow (no network until COMPLETE)
```
START   → JS: generate ID, start timer, enable stop section
STOP    → JS: pause timer, capture stopStartTime
RESUME  → JS: compute duration, push to currentRunStops[], restart timer
…repeat STOP/RESUME N times…
COMPLETE→ JS: build payload, POST /sync_session
```

#### 4.3 Export round-trip
```
Browser ──POST /sync_session {sessionId, cat, run, order, style, duration, stops[]}
Flask   ──sqlite3.connect(DATABASE_PATH)
Flask   ──INSERT ProductionSessions
Flask   ──INSERT ProductionDowntime × N
Flask   ──commit  (or rollback on error)
Flask   ──{status: "success"|"error", message}──▶ Browser
Browser ──alert + location.reload()  (success)
        ──alert with error message    (failure; data still in JS memory until reload)
```

#### 4.4 Payload contract (`POST /sync_session`)

```json
{
  "sessionId": "A1B2C3",
  "cat": "Pattern",
  "run": "1234",
  "order": "ORD-987",
  "style": "STY-42",
  "duration": "00:42:13",
  "stops": [
    { "reason": "Maint. Mech.", "note": "Belt slipping", "duration": "00:03:21" },
    { "reason": "Wait on Dye",  "note": "No note",       "duration": "00:01:05" }
  ]
}
```

---

### 5. Technology Stack

| Layer | Technology | Rationale |
|---|---|---|
| UI rendering | HTML5 + Tailwind CSS (CDN) | No build step; rapid iteration; high-contrast utility classes suit shop-floor visibility. |
| Client logic | Vanilla JavaScript | No framework overhead; entire app is one screen. |
| Web server | Flask (dev) / waitress (prod) | Lightweight; package layout supports tests; waitress runs cleanly on Windows. |
| DB driver | `sqlite3` (Python stdlib) | Zero install, zero config. |
| Database | SQLite (file-based) | Single-writer, embedded, trivial backup (`cp oee.db backup.db`). Right-sized for one terminal. |
| Fonts | Inter, JetBrains Mono (Google Fonts CDN) | Readable sans-serif for UI; mono for timers and IDs. |

---

### 6. Deployment Topology (current dev / target pilot)

**Current (development):**
```
[Developer laptop]
   └── python run.py        (Flask debug server, port 5000)
       └── sqlite3 ──▶ data/oee.db
```

**Pilot (recommended target):**
```
[Plant Windows host on LAN]
   ├── waitress (via serve.py) on port 80/5000
   │     └── app/
   │           └── sqlite3 ──▶ data/oee.db
   ├── Windows Service (NSSM-wrapped, see deploy/install-service.ps1)
   └── Scheduled Task: nightly  sqlite3 oee.db ".backup oee.YYYYMMDD.db"

[Line 04 terminal PC]
   └── Chromium-based browser, kiosk mode, points to http://<plant-host>:<port>/
```

> The Flask `debug=True` setting is **dev-only** and must be disabled before pilot rollout — debug mode exposes the Werkzeug debugger, which is a remote code execution surface. `serve.py` always runs with debug off.

---

### 7. Security Architecture

| Concern | Current state | Required for pilot |
|---|---|---|
| Credential storage | None — SQLite has no auth layer | File-system permissions: DB file readable only by the service account |
| Transport | HTTP, plain text, plant LAN | HTTPS via reverse proxy (IIS/nginx) if ever exposed beyond LAN |
| Authentication | None — any browser on the LAN can post sessions | Acceptable for v1 (single trusted terminal); add operator login in v2 if multi-user |
| Authorization | None | N/A for v1 |
| Input validation | Empty-payload guard returns 400; `or "N/A"` defaulting on individual fields | Add server-side type/length checks; parameterized queries are already in use |
| Audit | `CreatedAt` server timestamp only | Add operator ID and modification log if editing is introduced |

**Parameterized queries** are correctly used (`?` placeholders) throughout `app/database.py`, so SQL injection risk is low. The remaining surface is parameter type coercion and JSON shape validation.

---

### 8. Reliability & Failure Modes

| Failure | Current behavior | Risk |
|---|---|---|
| Database file missing or corrupt | `init_db()` recreates an empty schema; existing data lost if file is deleted | High — depends on backup discipline |
| Disk full | `sqlite3` raises `OperationalError`; transaction rolled back; operator sees error | Medium — recoverable if disk is freed |
| Partial insert (session OK, downtime fails) | `try/except` plus single transaction = both undone | Low — atomic by design |
| Duplicate COMPLETE click | Two POSTs; second insert fails on PK conflict (`SessionID` is unique) | Low — primary key prevents the dupe but operator sees an error |
| Browser tab closed mid-run | All in-memory state lost | High — no recovery path |
| `debug=True` left enabled | Werkzeug debugger PIN exposes RCE | **Critical** if reachable beyond localhost |
| Concurrent writers (multi-line, multi-terminal) | SQLite serializes writes via file lock; latency spikes possible | N/A in v1 (single terminal); migrate DB before adding lines |

**v1.1 mitigations** (deferred — see PRD §10):
- localStorage queue: persist payload before POST; clear on confirmed success; replay on reload.
- Disable COMPLETE button on first click until response received.
- Scheduled `.backup` job for the SQLite file.

---

### 9. Performance Characteristics

| Operation | Expected latency | Notes |
|---|---|---|
| Page load | < 500 ms | Single HTML doc + CDN assets |
| START / STOP / RESUME | < 16 ms | Pure DOM updates, no network |
| Active timer tick | 1 s interval | `setInterval`; acceptable drift for shift-length runs |
| COMPLETE → SQLite commit | < 50 ms | Local file write, two parameterized inserts |

The system has no batching, no caching, and no async workers. Concurrent load is minimal — one terminal, one operator, one session at a time.

---

### 10. Architectural Decisions & Trade-offs

| Decision | Rationale | Trade-off |
|---|---|---|
| SQLite for v1 | Zero-install, file-based, fits single-terminal scope | Single writer; multi-line rollout requires migrating to a networked DB |
| Database layer isolated to `app/database.py` | Swap to PostgreSQL or SQL Server is a one-file change | None significant |
| Client-generated Session ID | Simplifies client logic; no pre-flight call to server | Collision risk (6 chars, ~2B combinations) is non-zero at scale; consider server-generated UUIDs in v2 |
| In-memory session state (no draft persistence) | Simple; matches paper-form mental model | Tab close / reload before COMPLETE = data loss |
| Durations stored as `HH:MM:SS` strings | Human-readable in raw SELECTs | Cannot SUM/AVG without inline parsing — `sql/reports.sql` works around this; v1.1 should switch to INTEGER seconds |
| Tailwind via CDN | No build pipeline | Requires internet access at terminal; consider local copy for offline plants |
| Auto-init schema on app startup | Zero manual setup; first-run friendly | Surprises on a misconfigured `DATABASE_PATH` (creates an empty DB silently) |

---

### 11. Future-State Architecture (v2 sketch)

When the tool expands beyond Line 04, the architecture should evolve toward:

```
[Multiple line terminals]
       │
       ▼
[Reverse proxy (IIS/nginx, HTTPS)]
       │
       ▼
[Flask app behind WSGI (waitress/gunicorn)]
       ├── /sync_session     ──┐
       ├── /api/lines           │
       ├── /api/operators       │   parameterized,
       └── /api/sessions/{id}   │   idempotent,
                                ▼   transactional
                  [PostgreSQL or SQL Server]
                              │
                              ▼
                    [BI / Power BI / Reporting]
```

Additions: per-line config table, operator login, draft-persistence via localStorage + server-side session-recovery endpoint, integer-seconds durations, server-generated UUID session IDs, and a separate dashboard route for supervisors.

> The migration cost from SQLite is small: `app/database.py` is the only Python module that needs to change, and the schema in `sql/schema.sql` translates almost 1:1 (TEXT → VARCHAR/TEXT, INTEGER → INT/SERIAL).

---

### 12. File / Module Map (current)

| Path | Purpose |
|---|---|
| `app/__init__.py` | App factory; calls `init_db()` |
| `app/config.py` | `DATABASE_PATH` resolution |
| `app/database.py` | Schema + `save_session()` |
| `app/routes.py` | `GET /`, `POST /sync_session` |
| `app/templates/index.html` | Operator UI |
| `app/static/css/styles.css` | Custom styles + fonts |
| `app/static/js/terminal.js` | Run/stop/resume/export logic |
| `data/oee.db` | SQLite database (gitignored, auto-created) |
| `sql/schema.sql` | Canonical schema (also auto-applied) |
| `sql/reports.sql` | OEE views: session summary, downtime by reason, daily availability |
| `run.py` | Dev entry point |
| `serve.py` | Production entry point (waitress) |
| `deploy/install-service.ps1` | NSSM-based Windows service installer |
| `Dockerfile` | Container image (no system DB driver needed) |

---

### 13. Glossary

| Term | Meaning |
|---|---|
| OEE | Overall Equipment Effectiveness — manufacturing KPI combining availability, performance, and quality. |
| Session | One production run on Line 04, from START to COMPLETE & EXPORT. |
| Stop / Downtime event | A pause in active production captured between STOP and RESUME (or final COMPLETE). |
| Active Duration | Wall-clock time spent in the RUNNING state, excluding any STOPPED time. |
| SQLite | Embedded, file-based SQL database; ships with Python via the `sqlite3` stdlib module. |
| WSGI | Python web-server interface; the production replacement for `flask run` / `app.run(debug=True)`. |
