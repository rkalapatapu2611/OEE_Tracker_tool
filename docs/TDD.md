# Technical Design Document (TDD)
## Digital OEE Tool — Line 04 Production Terminal

---

### 1. Document Information

| Field | Value |
|---|---|
| Version | 1.0 |
| Date | 2026-05-08 |
| Status | Current implementation |
| Companion docs | `PRD.md` (product requirements), `ARCHITECTURE.md` (topology & components) |
| Stack | Python 3.x, Flask, sqlite3 (stdlib), SQLite, Tailwind CSS (CDN), HTML/JS |

This document captures the **technical design** behind the requirements in `PRD.md` — the API contracts, data model, validation rules, error-handling paths, configuration surface, and test coverage. For component breakdown and deployment topology, see `ARCHITECTURE.md`.

---

### 2. Stack & Storage Decision

| Layer | Choice | Rationale |
|---|---|---|
| Web framework | Flask (dev) / waitress (prod via `serve.py`) | Lightweight, package-friendly, runs cleanly on Windows. |
| DB driver | `sqlite3` (Python stdlib) | Zero install, zero config. |
| Database | SQLite file-based | Single-writer fits one shop-floor terminal. Trivial backup (`cp oee.db backup.db`). |
| UI | HTML5 + Tailwind CSS (CDN) + vanilla JS | No build step. One screen, no SPA framework needed. |

**SQLite was selected** because v1 is a single shop-floor terminal with a single writer. Migration to a networked database (PostgreSQL / SQL Server) is anticipated when expanding to multiple lines — only `app/database.py` needs to change; the schema in `sql/schema.sql` translates 1:1.

---

### 3. API Contracts

The browser communicates with the Flask backend over two HTTP endpoints. All request and response bodies use UTF-8 JSON unless otherwise noted.

#### 3.1 `GET /`

Renders the single-page terminal UI.

| Aspect | Value |
|---|---|
| Method | `GET` |
| Path | `/` |
| Auth | None (v1.0) |
| Request body | _(none)_ |
| Success | `200 OK` — `text/html` page (`index.html`) |
| Errors | `500` if template rendering fails |

#### 3.2 `POST /sync_session`

Persists a completed run and its downtime events.

| Aspect | Value |
|---|---|
| Method | `POST` |
| Path | `/sync_session` |
| Auth | None; same-origin enforced via `Origin` header check |
| Content-Type | `application/json` |
| Idempotency | None in v1.0 — duplicate `sessionId` is rejected by PK (returns 500). See §6.6. |

##### 3.2.1 Request schema

```json
{
  "sessionId": "string (1..256, 6-char alphanumeric in practice)",
  "cat":       "string (one of: Pattern | Leader | Tailout | Rewash | Redry)",
  "run":       "string (free text, defaults to 'N/A' if empty)",
  "order":     "string (free text, defaults to 'N/A' if empty)",
  "style":     "string (free text, defaults to 'N/A' if empty)",
  "duration":  "string (HH:MM:SS — total active/uptime duration)",
  "stops": [
    {
      "reason":   "string (one of the stop-reason dropdown values)",
      "duration": "string (HH:MM:SS — stop length)",
      "note":     "string (free text, max 4096 chars; 'No note' if empty)"
    }
  ]
}
```

**Validation rules** (enforced by `validate_session` in `app/database.py`):
- All seven top-level keys are required (`sessionId`, `cat`, `run`, `order`, `style`, `duration`, `stops`).
- `stops` must be a JSON array; non-array → 400.
- `stops` length ≤ 500 (`MAX_STOPS`); above → 400.
- Each stop object must contain `reason`, `duration`, `note`.
- All string fields are coerced to `str` and clipped: top-level/stop fields to 256 chars (`MAX_FIELD_LEN`); `note` to 4096 chars (`MAX_NOTE_LEN`).

##### 3.2.2 Example request

```http
POST /sync_session HTTP/1.1
Host: localhost:5000
Origin: http://localhost:5000
Content-Type: application/json

{
  "sessionId": "A7K2QX",
  "cat":       "Pattern",
  "run":       "R-104",
  "order":     "ORD-9921",
  "style":     "STY-44",
  "duration":  "01:23:45",
  "stops": [
    {"reason": "Maint. Mech.", "duration": "00:04:12", "note": "Replaced solenoid"},
    {"reason": "Wait on Dye",  "duration": "00:11:00", "note": "No note"}
  ]
}
```

##### 3.2.3 Response schema

| Status | Body | Meaning |
|---|---|---|
| `200 OK` | `{"status":"success","message":"Session exported to SQLite"}` | Both tables written and committed. |
| `400 Bad Request` | `{"status":"error","message":"Invalid payload"}` | Body was empty / not JSON. |
| `400 Bad Request` | `{"status":"error","message":"missing field(s): <names>"}` | Required key(s) absent. |
| `400 Bad Request` | `{"status":"error","message":"'stops' must be a list"}` | Type mismatch on `stops`. |
| `400 Bad Request` | `{"status":"error","message":"'stops' exceeds max length of 500"}` | Too many stops. |
| `400 Bad Request` | `{"status":"error","message":"stops[<i>] missing '<key>'"}` | Stop object malformed. |
| `403 Forbidden` | `{"status":"error","message":"Origin not allowed"}` | Cross-origin POST blocked. |
| `500 Internal Server Error` | `{"status":"error","message":"Database write failed"}` | Insert raised; transaction rolled back (includes duplicate `SessionID`). |

##### 3.2.4 Cross-origin policy

Implemented in `app/routes.py::_origin_allowed`:
- Requests with no `Origin` header (curl, server-to-server) → **accepted**. Same-origin browser POSTs always include `Origin` via `fetch`.
- Requests with `Origin` matching `request.host` (or in `ALLOWED_ORIGINS` config) → **accepted**.
- Otherwise → **403**.

---

### 4. Data Model

SQLite uses dynamic typing; the types listed below are declarations
(affinity hints) rather than hard constraints.

#### 4.1 `ProductionSessions`
| Column | Type | Notes |
|---|---|---|
| SessionID | TEXT | PK; client-generated, 6-char alphanumeric |
| Category | TEXT NOT NULL | Pattern / Leader / Tailout / Rewash / Redry |
| RunNo | TEXT | Operator-entered |
| OrderNo | TEXT | Operator-entered |
| Style | TEXT | Operator-entered |
| ActiveDuration | TEXT NOT NULL | `HH:MM:SS` (excludes stopped time) |
| CreatedAt | TEXT NOT NULL | ISO-8601 timestamp written by the server |

#### 4.2 `ProductionDowntime`
| Column | Type | Notes |
|---|---|---|
| DowntimeID | INTEGER | PK; AUTOINCREMENT |
| SessionID | TEXT NOT NULL | FK → ProductionSessions.SessionID |
| StopReason | TEXT NOT NULL | From dropdown |
| StopDuration | TEXT NOT NULL | `HH:MM:SS` |
| StopNotes | TEXT | Free text; defaults to `"No note"` |

#### 4.3 Indexes
```sql
CREATE INDEX IF NOT EXISTS IX_Sessions_CreatedAt
    ON ProductionSessions(CreatedAt);
CREATE INDEX IF NOT EXISTS IX_Downtime_SessionID
    ON ProductionDowntime(SessionID);
```

#### 4.4 PRAGMAs

Set once at `init_db()` (sticky on the file):
```sql
PRAGMA journal_mode = WAL;       -- readers don't block the writer
PRAGMA synchronous  = NORMAL;    -- balance durability and write latency
```

Set per connection in `get_connection()`:
```sql
PRAGMA foreign_keys = ON;        -- enforce FK on ProductionDowntime.SessionID
PRAGMA busy_timeout = 5000;      -- wait up to 5s on lock contention
```

#### 4.5 Schema management

- Schema is auto-applied via `executescript(SCHEMA_SQL)` inside `init_db()`, called from `create_app()`. First-run friendly; no manual migration step in v1.
- `sql/schema.sql` is the canonical reference and is functionally identical to `SCHEMA_SQL` embedded in `app/database.py`.

> **v1.1 note:** Store durations as integer seconds rather than `HH:MM:SS` strings to simplify aggregation. The `sql/reports.sql` views currently parse the strings inline as a workaround.

---

### 5. Validation Implementation

Defined in `app/database.py`:

| Constant | Value | Purpose |
|---|---|---|
| `MAX_FIELD_LEN` | 256 | Cap on top-level and stop string fields. |
| `MAX_NOTE_LEN` | 4096 | Cap on stop comment / note text. |
| `MAX_STOPS` | 500 | Cap on number of stop events per session. |
| `REQUIRED_SESSION_KEYS` | `("sessionId","cat","run","order","style","duration","stops")` | Keys that must be present in the POST body. |
| `REQUIRED_STOP_KEYS` | `("reason","duration","note")` | Keys that must be present on each stop object. |

Algorithm (`validate_session(data)`):
1. Reject if `data` is not a `dict` → `InvalidSessionPayload("payload must be a JSON object")`.
2. Compute `missing = REQUIRED_SESSION_KEYS \ data.keys()` → if non-empty, raise.
3. Reject if `data["stops"]` is not a list, or `len > MAX_STOPS`.
4. For each stop: ensure object shape, then `_clip` each field to its cap.
5. Return a clipped copy. The route surfaces `InvalidSessionPayload` as a 400.

`_clip(value, limit)` coerces non-string values to `str` and truncates; `None` becomes `""`.

---

### 6. Error Handling Paths

#### 6.1 Empty / malformed JSON body
`request.get_json(silent=True)` returns `None` → route returns `400 {"status":"error","message":"Invalid payload"}`. No DB call.

#### 6.2 Validation failure
`validate_session` raises `InvalidSessionPayload`; route returns `400` with the exception message. No DB call.

#### 6.3 Cross-origin POST
`_origin_allowed()` returns `False` → route returns `403` immediately. No JSON parse, no DB call.

#### 6.4 DB integrity error (duplicate `SessionID`)
`save_session` catches `sqlite3.IntegrityError`; logs at WARNING; returns `False`. Route returns `500 "Database write failed"`. No partial write — both inserts share one transaction; the first `INSERT INTO ProductionSessions` fails first.

#### 6.5 Generic DB error (locked file, disk full, permission denied)
`save_session` catches `sqlite3.Error`; logs via `log.exception`; returns `False`. Route returns `500`. SQLite rolls back the transaction automatically when the `with` block exits without commit.

#### 6.6 Concurrent writer / locked file
Second writer waits up to `busy_timeout=5000ms`, then raises `OperationalError` (subclass of `sqlite3.Error`) → handled as §6.5. v1.0 explicitly disallows this scenario (one terminal per DB file).

#### 6.7 Process crash mid-transaction
SQLite WAL recovery on next open rolls forward only committed transactions. Partial inserts are dropped. Single `conn.commit()` at the end of `save_session` is the only commit point.

---

### 7. Configuration

#### 7.1 Environment variables

| Name | Default | Resolved by | Purpose |
|---|---|---|---|
| `DATABASE_PATH` | `data/oee.db` | `Config.database_file()` | SQLite file location. Relative paths resolved against the project root. |
| `ALLOWED_ORIGINS` | `[]` (same-host fallback) | `current_app.config["ALLOWED_ORIGINS"]` | Optional explicit allowlist of `scheme://host[:port]` strings for cross-origin POSTs. |

#### 7.2 Flask app configuration

- `create_app()` calls `init_db()` so the schema and indexes exist before the first request.
- Debug mode is **dev-only**. Production runs under `waitress` via `serve.py` with `debug=False`. Enabling Werkzeug debug on a network-reachable host exposes RCE.

---

### 8. Performance Design

| Operation | Target | Implementation note |
|---|---|---|
| Page load (`GET /`) | < 1 s | Single HTML doc + CDN assets; no DB call. |
| START / STOP / RESUME | < 100 ms tap-to-state-change | Pure DOM updates; no network call. |
| Active timer tick | 1 s `setInterval` | Acceptable drift over a shift; recomputed from wall clock if precision needed. |
| `POST /sync_session` round-trip | < 500 ms p95 (≤ 50 stops) | Local file write; two parameterized inserts in one transaction. |

No batching, no caching, no async workers. Concurrency is one terminal × one operator × one session.

---

### 9. Security Implementation

| Concern | Mechanism |
|---|---|
| SQL injection | Parameterized `?` placeholders throughout `app/database.py`. No string concatenation into SQL. |
| Cross-origin POST | `_origin_allowed()` in `app/routes.py` rejects mismatched `Origin` with `403`. |
| Payload size | Field-level clipping (256 / 4096) and `MAX_STOPS=500`. Flask's default `MAX_CONTENT_LENGTH` applies as a backstop. |
| File-system access | DB file should be readable/writable only by the service account running the app. Operationalized via Windows file ACLs on the deployed host. |
| Auth | **None** in v1.0 — single trusted terminal on plant LAN. Acceptable per scope. |
| Transport | HTTP plain text on plant LAN. HTTPS via reverse proxy required if ever exposed beyond LAN. |

---

### 10. Test Coverage Map

`tests/test_routes.py` exercises:

| Test | Endpoint behavior verified |
|---|---|
| `test_index_renders` | `GET /` returns 200 with `Line 04 Terminal` in body. |
| `test_sync_session_rejects_empty_body` | `POST /sync_session` with empty body → 400. |
| `test_sync_session_rejects_missing_fields` | Missing required keys → 400 with `"missing"` message. |
| `test_sync_session_rejects_non_list_stops` | `stops: "not-a-list"` → 400. |
| `test_sync_session_rejects_cross_origin` | `Origin: http://evil.example.com` → 403. |

Gaps to add as the contract grows:
- Successful end-to-end POST + DB row assertion.
- Duplicate `SessionID` → 500.
- `stops.length = 501` → 400 with cap message.
- Field-length clipping (256 / 4096) round-trip.

---

### 11. File / Module Map

| Path | Purpose |
|---|---|
| `app/__init__.py` | App factory; calls `init_db()`. |
| `app/config.py` | `DATABASE_PATH` resolution against project root. |
| `app/database.py` | `init_db()`, `get_connection()`, `validate_session()`, `save_session()`. Embeds `SCHEMA_SQL` and validation constants. |
| `app/routes.py` | Blueprint with `GET /` and `POST /sync_session`; `_origin_allowed()` CSRF check. |
| `app/templates/index.html` | Operator UI. |
| `app/static/css/styles.css` | Custom styles + fonts. |
| `app/static/js/terminal.js` | Run/stop/resume/export logic; in-browser session state. |
| `data/oee.db` | SQLite database (gitignored, auto-created). |
| `sql/schema.sql` | Canonical schema (also auto-applied at runtime). |
| `sql/reports.sql` | OEE views: session summary, downtime by reason, daily availability. |
| `run.py` | Dev entry point (Flask debug). |
| `serve.py` | Production entry point (waitress). |
| `tests/test_routes.py` | Smoke tests for the two endpoints. |

---

### 12. Frontend State (Browser Memory)

Held in `app/static/js/terminal.js`; lost on reload until a successful export.

| Variable | Purpose |
|---|---|
| `currentSessionId` | 6-char ID generated client-side at START. |
| `currentRunStops[]` | Array of `{reason, duration, note}` for stops in the current run. |
| `activeSeconds` | Running counter; excludes time spent in STOPPED state. |
| `timerInterval` | `setInterval` handle for the active-duration ticker. |
| `stopStartTime` | `Date` captured at STOP, used to compute stop duration on RESUME / COMPLETE. |
| `isRunning`, `isStopped` | Booleans driving UI state. |

State machine:
```
IDLE ──START──▶ RUNNING ──STOP──▶ STOPPED ──RESUME──▶ RUNNING
                   │                  │
                   │                  └──COMPLETE──▶ EXPORT ──▶ reload
                   └─────────────────────COMPLETE──▶ EXPORT ──▶ reload
```
