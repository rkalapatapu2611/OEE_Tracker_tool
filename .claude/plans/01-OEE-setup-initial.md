# 01 — OEE Setup (Initial Scaffold from Scratch)

> Target path after plan exit: `.claude/plans/01-OEE-setup-initial.md`
> (Plan-mode permits only one writable file; copy this content there after `ExitPlanMode`.)

---

## Context

Rebuild the **Digital OEE Tool — Line 04 Production Terminal** v1.0 from an empty
directory. The product is a single-page Flask + SQLite operator terminal that
captures production runs and downtime events for OEE reporting. Source of truth
for *what* it does: `docs/PRD.md` (FR-1..FR-17, EC-1..EC-11, AC-1..AC-18).
Source of truth for *how*: `docs/TDD.md` and `docs/ARCHITECTURE.md`.

This plan reproduces the existing implementation (already present in `app/`) so
that a fresh checkout — or a parallel build on a new machine — can be stood up
deterministically and pass the same acceptance criteria.

Stack (PRD §2 / TDD §2):
- Python 3.10+, Flask 3, waitress (prod), `sqlite3` stdlib, file-based SQLite
- HTML5 + Tailwind (CDN) + vanilla JS — no build step
- pytest for smoke tests

Scope guardrails:
- Single Line 04 terminal, single operator, no auth (PRD §7).
- Frontend matches the **live** `app/static/js/terminal.js`, which includes the
  v1.1 localStorage queue and pending-export retry. PRD §10 calls these out as
  v1.1 work; the live JS already implements them, so include them in the
  rebuild — flagged in §6 below.

---

## Target tree (final state)

```
Digital OEE Tool/
├── app/
│   ├── __init__.py          # create_app() factory + init_db()
│   ├── config.py            # DATABASE_PATH, SECRET_KEY, ALLOWED_ORIGINS
│   ├── database.py          # SCHEMA_SQL, validate_session, save_session
│   ├── routes.py            # GET /, POST /sync_session, _origin_allowed
│   ├── templates/index.html # Operator UI (Tailwind CDN)
│   └── static/
│       ├── css/styles.css   # Custom fonts + stop-badge pulse
│       └── js/terminal.js   # State machine + localStorage + export queue
├── data/                    # gitignored; SQLite file lives here
├── deploy/
│   ├── install-service.ps1  # NSSM-based Windows service installer
│   └── README.md
├── docs/
│   ├── PRD.md
│   ├── TDD.md
│   ├── ARCHITECTURE.md
│   └── CODE_WALKTHROUGH.md
├── sql/
│   ├── schema.sql           # Canonical DDL (also embedded in database.py)
│   └── reports.sql          # vw_SessionSummary, vw_DowntimeByReason, vw_DailyAvailability
├── tests/
│   ├── __init__.py
│   └── test_routes.py
├── .env.example
├── .gitignore
├── .dockerignore
├── Dockerfile
├── README.md
├── requirements.txt
├── run.py                   # dev entry — flask debug server
└── serve.py                 # prod entry — waitress WSGI
```

---

## Build order (12 steps)

Each step is one logical commit. Verification at the end of every step keeps the
build green.

### Step 1 — Repo skeleton + Python environment

1. `git init`; create `.gitignore` excluding: `.venv/`, `__pycache__/`,
   `data/*.db`, `.env`, `*.pyc`, `.pytest_cache/`, `*.log`.
2. Create `requirements.txt`:
   ```
   Flask>=3.0
   python-dotenv>=1.0
   waitress>=3.0
   ```
3. `python -m venv .venv && .\.venv\Scripts\pip install -r requirements.txt`.
4. Create empty dirs: `app/`, `app/templates/`, `app/static/css/`,
   `app/static/js/`, `data/`, `deploy/`, `docs/`, `sql/`, `tests/`.

**Verify:** `python -c "import flask, waitress, dotenv"` succeeds.

### Step 2 — `app/config.py`

Implement `Config` with:
- `PROJECT_ROOT = Path(__file__).resolve().parent.parent`
- `DATABASE_PATH = os.getenv("DATABASE_PATH", "data/oee.db")`
- `SECRET_KEY = os.getenv("SECRET_KEY") or secrets.token_hex(32)`
- `ALLOWED_ORIGINS` parsed from comma-separated env (TDD §7.1)
- Classmethod `database_file()` returning an absolute `Path`, resolving relative
  paths against `PROJECT_ROOT`.

### Step 3 — `app/database.py` (TDD §3.2.1, §4, §5)

Constants: `MAX_FIELD_LEN=256`, `MAX_NOTE_LEN=4096`, `MAX_STOPS=500`,
`REQUIRED_SESSION_KEYS`, `REQUIRED_STOP_KEYS`.

Implement:
1. `SCHEMA_SQL` — `ProductionSessions`, `ProductionDowntime`, two indexes
   (TDD §4.1–§4.3). Keep it byte-identical to `sql/schema.sql` (Step 8).
2. `init_db()` — `mkdir(parents=True)`, `executescript(SCHEMA_SQL)`,
   set `journal_mode=WAL`, `synchronous=NORMAL` (TDD §4.4 sticky pragmas).
3. `get_connection()` — context manager; per-conn `foreign_keys=ON`,
   `busy_timeout=5000`.
4. `class InvalidSessionPayload(ValueError)`.
5. `_clip(value, limit)` — `None`→`""`, coerce to `str`, truncate.
6. `validate_session(data)` — implement TDD §5 algorithm exactly: dict check,
   missing-keys check, stops list+length, per-stop shape, return clipped copy.
7. `save_session(data)` — single transaction: insert one `ProductionSessions`
   row + N `ProductionDowntime` rows; commit; catch `IntegrityError` (dup PK)
   and generic `sqlite3.Error`; log + return False on failure.

**Why one transaction:** FR-12 atomicity; either both tables get all rows or none.

### Step 4 — `app/routes.py` (TDD §3, §6)

1. Blueprint `bp = Blueprint("main", __name__)`.
2. `_origin_allowed()` — accept missing `Origin`; accept if in
   `ALLOWED_ORIGINS`; else compare `urlparse(origin).netloc == request.host`.
3. `GET /` — `render_template("index.html")`.
4. `POST /sync_session` — order: origin → JSON parse → `validate_session` →
   `save_session`. Status code matrix per TDD §3.2.3.

**Why this order:** `_origin_allowed` first means cross-origin POSTs never
reach JSON parsing or DB.

### Step 5 — `app/__init__.py`

`create_app(config_class=Config)` factory:
1. `Flask(__name__)`, `app.config.from_object(config_class)`.
2. Configure root logger only if no handlers (avoid duplicate handlers under
   `pytest`/`waitress`).
3. Call `init_db()` so first request never hits a missing schema.
4. Register `main_bp`.

### Step 6 — `app/templates/index.html` (PRD §6.4, FR-15..FR-17)

Single-page layout:
- Header: pulsing dot + `Line 04 Terminal (SQLite)`, DB status text, live
  `#clock` (HH:MM:SS, 24h).
- Start section: `START RUN` button, `#session-display`, `#active-timer`
  (with `#status-label` and `#elapsed`), Category dropdown
  (Pattern/Leader/Tailout/Rewash/Redry — FR-3), free-text Run/Order/Style.
- Stop section (initially `opacity-50 pointer-events-none` per FR-16): `STOP`,
  `RESUME`, `COMPLETE & EXPORT`; Stop Reason dropdown
  (Normal Stop/Maint. Mech./Maint. Elec./Wait on Dye/Solenoids — FR-6); textarea
  `#comments`.
- Right rail: shift log list with search + CSV export button.
- Tailwind via CDN `<script src="https://cdn.tailwindcss.com">`.
- Tap targets ≥ 48 px on the five primary controls (PRD §7.2, AC-13).
- Load `terminal.js` at end of `<body>`.

### Step 7 — `app/static/css/styles.css` + `app/static/js/terminal.js`

**styles.css:** Inter + JetBrains Mono via Google Fonts; `.mono` utility;
`.stop-badge` pulse keyframe used when `STOPPED`.

**terminal.js** — state machine (TDD §12, ARCHITECTURE §3.1):

State object (single source of truth, persisted to `localStorage`):
```javascript
{ isRunning, isStopped, sessionId, runStartedAt, accumulatedActiveMs,
  segmentStartedAt, stopStartedAt, stops[], fields:{category,run,order,style} }
```

Storage keys: `oee.runState.v1`, `oee.shiftLog.v1`, `oee.pendingExports.v1`.

Functions to implement:
- `generateId()` — 12-char hex from `crypto.randomUUID()` (Math.random fallback).
  PRD FR-1 specifies 6 chars; live impl uses 12 to lower collision risk
  (PRD §10 risk #5). Note this in CHANGELOG / README.
- `formatTime(seconds)` — `HH:MM:SS` via `Date(s*1000).toISOString().substr(11,8)`.
- `activeSecondsNow()` / `downSecondsNow()` — wall-clock-based, immune to
  `setInterval` drift (TDD §8 footnote).
- `handleStart()` — require Run# or Order# (better than the PRD's blanket
  `N/A` default at the entry point; the `N/A` fallback still applies at
  payload-build time to honor FR-4 / EC-3).
- `handleStop()` / `handleResume()` — bank active segment ms, push stop record
  with reason+note+duration (`'No note'` if blank — EC-4).
- `handleFinalComplete()` —
  1. Guard against double-click (`exportInFlight`) — addresses EC-6.
  2. If `STOPPED`, close the in-progress stop (FR-10, EC-2).
  3. Build payload, push to `pendingExports`, persist queue, then flush.
  4. On success: reset form (no full `location.reload()` — keeps shift log).
  5. On network failure: leave queued for retry (EC-11).
- `flushPendingExports()` — drain queue; on `response.ok && status==='success'`
  shift; on validation/dup rejection drop + alert; on network throw, keep queue
  and break.
- `applyStateToDOM()` — single render function reading `state`; rehydration on
  `DOMContentLoaded` restores a mid-run after refresh.
- `handleExportCsv()` — flatten `shiftLog` to one row per stop (or one empty
  row if no stops); `csvCell()` quotes `"`, `,`, `\n`, `\r`.
- `beforeunload` guard while `isRunning` to prompt before tab close.

**Verify:** `python run.py`, hit `http://localhost:5000`, run START → STOP →
RESUME → COMPLETE; refresh mid-run and confirm rehydration.

### Step 8 — `sql/schema.sql` + `sql/reports.sql`

`schema.sql` — copy `SCHEMA_SQL` text verbatim with comments. Used by DBAs and
as a hand-apply path: `sqlite3 data/oee.db < sql/schema.sql`.

`reports.sql` — three views:
- `vw_SessionSummary` — totals per session with stop count + total downtime.
- `vw_DowntimeByReason` — Pareto: count + total seconds per reason.
- `vw_DailyAvailability` — `SUM(active) / (SUM(active)+SUM(downtime))` per day.
- All three parse `HH:MM:SS` inline (TDD §4 v1.1 note flags switching to int
  seconds).

### Step 9 — Entry points

`run.py`:
```python
from dotenv import load_dotenv; load_dotenv()
from app import create_app
if __name__ == "__main__":
    app = create_app()
    app.run(host="0.0.0.0",
            port=int(os.getenv("FLASK_PORT", "5000")),
            debug=os.getenv("FLASK_DEBUG","0")=="1")
```

`serve.py` — same load order, but `from waitress import serve; serve(app, ...)`.
Print bind line. **Never** flip `debug=True` here (ARCHITECTURE §6 callout).

### Step 10 — `tests/test_routes.py` (TDD §10)

Use Flask's test client — no live server needed.

Tests to land in this commit (matches existing coverage, plus the gaps TDD §10
calls out):
- `test_index_renders` — `GET /` 200, body contains `Line 04 Terminal`.
- `test_sync_session_rejects_empty_body` — POST `{}` → 400.
- `test_sync_session_rejects_missing_fields` — missing `cat` → 400 + "missing".
- `test_sync_session_rejects_non_list_stops` — `stops: "x"` → 400.
- `test_sync_session_rejects_cross_origin` — `Origin: http://evil` → 403.
- `test_sync_session_happy_path` — full payload → 200 + row in
  `ProductionSessions` and matching downtime rows. Use a `tmp_path` DB and
  monkeypatch `DATABASE_PATH` before `create_app()`.
- `test_sync_session_duplicate_session_id` — same ID twice → second 500.
- `test_sync_session_stops_cap` — `stops` length 501 → 400 with cap message.

`tests/__init__.py` — empty (marks tests dir as a package; required so
pytest discovery works under Windows path quirks).

**Verify:** `pytest -q` — all pass.

### Step 11 — Deploy artifacts

`deploy/install-service.ps1` — wraps `python serve.py` as a Windows service via
NSSM. Idempotent: `nssm install`, set `AppDirectory`, `AppStdout`, `AppStderr`,
auto-start.

`deploy/README.md` — operator runbook: install service, scheduled backup
(`sqlite3 oee.db ".backup oee.YYYYMMDD.db"`), kiosk-mode browser config.

`Dockerfile` — `python:3.12-slim`, copy app, `pip install -r requirements.txt`,
`CMD ["python","serve.py"]`. `.dockerignore` excludes `.venv`, `data/`,
`__pycache__`.

`.env.example` — documents `DATABASE_PATH`, `SECRET_KEY`, `ALLOWED_ORIGINS`,
`FLASK_DEBUG`, `FLASK_PORT`, `SERVE_HOST`, `SERVE_PORT`, `SERVE_THREADS`.

### Step 12 — Project docs

`README.md` — quickstart, project tree, ops notes (matches existing).

`docs/` — copy in `PRD.md`, `TDD.md`, `ARCHITECTURE.md`, `CODE_WALKTHROUGH.md`
verbatim from this repo. They are the contract; the build is conformant if the
docs read correctly against the running system.

---

## Critical files (with reuse references)

These are the files where most of the design decisions concentrate. Reuse the
exact code in this repo as the reference implementation:

| File | Reference lines | Why it matters |
|---|---|---|
| `app/database.py` | 47–128 (validation), 131–180 (save) | Validation contract + atomic write |
| `app/routes.py`   | 11–30 (origin), 38–54 (handler) | CSRF defense + status-code matrix |
| `app/__init__.py` | 11–23 | Init order: config → init_db → blueprint |
| `app/static/js/terminal.js` | 112–138 (start), 167–211 (complete), 227–257 (queue) | State machine + offline queue |
| `sql/reports.sql` | full file | BI hand-off — proves schema is fit for purpose |

---

## Out of scope for this plan

Listed only so they don't sneak in:
- Multi-line support, auth, edit-after-export (PRD §7.1).
- Mobile/phone form factors.
- Migration to PostgreSQL/SQL Server (only `app/database.py` would change —
  TDD §2). Defer to plan `02-…`.
- Server-generated UUID session IDs (PRD §10 risk #5). Defer to plan `02-…`.
- Integer-second duration columns (TDD §4 v1.1 note). Defer.

---

## Verification (end-to-end gate)

Run all of the following on a clean clone before declaring the rebuild done:

1. **Install + smoke**
   ```powershell
   python -m venv .venv; .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   pytest -q                    # expect green
   python run.py                # expect "Running on http://0.0.0.0:5000"
   ```

2. **PRD acceptance walkthrough** (manual, ~5 min):
   - Open `http://localhost:5000`.
   - **AC-1, AC-11**: header shows wall-clock + DB indicator; START produces
     a session ID.
   - **AC-2, AC-5**: all 5 categories and 5 stop reasons present.
   - **AC-3**: blank Run/Order/Style flow through as `"N/A"` in the DB.
   - **AC-4, AC-17**: STOP flips badge to pulsing red within 100 ms.
   - **AC-6, AC-7**: 3 stop/resume cycles → 1 session row + 3 downtime rows
     sharing `SessionID`.
   - **AC-8**: COMPLETE while STOPPED still records the in-progress stop.
   - **AC-9**: success alert + form reset.
   - **AC-10**: kill DB write (e.g. chmod the file) → explicit error, in-memory
     state preserved (queue retains entry).
   - **AC-12**: stop section is visually disabled before START.

3. **DB inspection**
   ```powershell
   .\.venv\Scripts\python.exe -c "import sqlite3; c=sqlite3.connect('data/oee.db'); print(c.execute('SELECT * FROM ProductionSessions').fetchall()); print(c.execute('SELECT * FROM ProductionDowntime').fetchall())"
   ```

4. **Reports**
   ```powershell
   sqlite3 data\oee.db ".read sql/reports.sql"
   sqlite3 data\oee.db "SELECT * FROM vw_SessionSummary;"
   ```

5. **Production-mode check**
   ```powershell
   python serve.py
   ```
   Confirm bind message; load page; complete a run; confirm row written.

If all five sections pass, the rebuild matches the live tree and is ready for
the pilot gate (PRD §11 / AC-16, AC-17).
