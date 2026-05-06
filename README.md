# Digital OEE Tool

A web-based production terminal for Line 04 that captures runs and downtime
events and persists them to a local SQLite database for OEE reporting.

> See [`docs/PRD.md`](docs/PRD.md) for product requirements and
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for system design.

---

## Project structure

```
Digital OEE Tool/
├── app/                    # Flask application package
│   ├── __init__.py         # App factory (create_app)
│   ├── config.py           # Env-driven configuration
│   ├── database.py         # SQLite persistence layer
│   ├── routes.py           # HTTP routes / blueprint
│   ├── templates/
│   │   └── index.html      # Operator terminal UI
│   └── static/
│       ├── css/styles.css  # Custom styles + fonts
│       └── js/terminal.js  # Run / stop / resume / export logic
├── data/                   # SQLite database file (gitignored, auto-created)
├── deploy/                 # Windows service install script + deploy docs
├── docs/                   # PRD + architecture
├── sql/
│   ├── schema.sql          # CREATE TABLE scripts (also auto-applied at startup)
│   └── reports.sql         # Views + Pareto/availability queries
├── tests/                  # Pytest smoke tests
├── .dockerignore
├── .env.example            # Template for local env file
├── .gitignore
├── Dockerfile              # Production container image
├── README.md
├── requirements.txt
├── run.py                  # Dev entry point (Flask debug server)
└── serve.py                # Production entry point (waitress WSGI)
```

---

## Getting started

### 1. Prerequisites
- Python 3.10+
- That's it. SQLite ships with Python — no separate database server, no driver install.

### 2. Install dependencies
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 3. Configure environment (optional)
```powershell
Copy-Item .env.example .env
# Defaults are sensible — edit only if you want to relocate the .db file.
```

### 4. Run the application

**Development** (auto-reload, single thread):
```powershell
python run.py
```

**Production** (waitress, multi-threaded):
```powershell
python serve.py
```

The SQLite database (`data/oee.db` by default) and its schema are created
automatically on first run. Open http://localhost:5000 in a browser.

For pilot deployment as a Windows service or via Docker, see
[`deploy/README.md`](deploy/README.md).

### 5. Reporting
After at least one session has been exported, apply `sql/reports.sql` to
create three OEE-friendly views — `vw_SessionSummary`, `vw_DowntimeByReason`,
and `vw_DailyAvailability`:

```powershell
sqlite3 data\oee.db ".read sql/reports.sql"
```

These views can be consumed directly by Power BI, Excel, or any SQLite-aware
reporting tool.

### 6. Run tests
```powershell
pip install pytest
pytest
```

---

## Operator workflow

1. **START RUN** — generates a session ID and starts the active-duration timer.
2. Fill in **Category**, **Run #**, **Order #**, **Style**.
3. **STOP** when production pauses; pick a reason and add notes.
4. **RESUME** to continue, or **COMPLETE & EXPORT** to write the session to SQLite.

Each completed run produces one row in `ProductionSessions` and N rows in
`ProductionDowntime`, linked by `SessionID`.

---

## Backups

Because the database is a single file, backup is just a file copy. Recommended:

```powershell
# Hot backup (safe while the app is running, uses the SQLite backup API)
sqlite3 data\oee.db ".backup data\oee.backup.db"
```

For multi-line / multi-writer scenarios, migrate to a networked database
(PostgreSQL or SQL Server) — the persistence layer in `app/database.py` is
the only file that needs to change.

---

## Open items

The PRD and ARCHITECTURE docs both flag known v1 gaps that should be addressed
before pilot rollout — notably offline buffering in the browser, idempotent
exports, and replacing `HH:MM:SS` strings with integer-second columns.
