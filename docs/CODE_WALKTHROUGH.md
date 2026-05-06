# Code Walkthrough — UI ↔ Backend

A guided tour for someone with a data-engineering / analytics background who
hasn't worked on full-stack web apps. The goal is to make this codebase feel
like a familiar pipeline: **events flow from the browser through HTTP into
Flask, get inserted into SQLite, and a status flows back.**

---

## 1. Mental model

Think of the app as **two separate processes that only talk over HTTP**:

```
   ┌─────────────────────────┐                ┌─────────────────────────┐
   │  Browser (operator PC)  │   HTTP/JSON    │  Flask server (Python)  │
   │  - HTML / CSS / JS      │ ◀─────────────▶│  - routes.py            │
   │  - DOM events           │                │  - database.py          │
   │  - fetch() calls        │                │  - sqlite3 stdlib       │
   └─────────────────────────┘                └─────────────────────────┘
                                                          │
                                                          ▼
                                                  ┌──────────────┐
                                                  │  oee.db      │
                                                  │  (SQLite)    │
                                                  └──────────────┘
```

Two important truths:

1. **Files in `app/static/` and `app/templates/` run in the browser.** They
   are sent over the wire and executed on the operator's PC. Python code
   never runs in the browser.
2. **Files in `app/*.py` run on the server.** They never run in the browser.
   The only way the browser can talk to them is by making an HTTP request.

The bridge between the two worlds is JSON — the same idea as a Kafka message
or a row in a staging table: a structured payload with an agreed-upon shape.

---

## 2. The data contract (the "schema" between UI and backend)

Every time the operator presses **COMPLETE & EXPORT**, the browser sends this
JSON to the server:

```json
{
  "sessionId": "A1B2C3",
  "cat":       "Pattern",
  "run":       "1234",
  "order":     "ORD-987",
  "style":     "STY-42",
  "duration":  "00:42:13",
  "stops": [
    { "reason": "Maint. Mech.", "note": "Belt slipping", "duration": "00:03:21" },
    { "reason": "Wait on Dye",  "note": "No note",       "duration": "00:01:05" }
  ]
}
```

If you've worked with row schemas, this is exactly that — a typed contract
between the producer (the browser) and the consumer (Flask + SQLite). Both
ends must agree on the keys and types, or things break silently.

The contract maps to the database like this:

| JSON field    | SQL table              | SQL column      |
|---------------|------------------------|-----------------|
| `sessionId`   | ProductionSessions     | SessionID       |
| `cat`         | ProductionSessions     | Category        |
| `run`         | ProductionSessions     | RunNo           |
| `order`       | ProductionSessions     | OrderNo         |
| `style`       | ProductionSessions     | Style           |
| `duration`    | ProductionSessions     | ActiveDuration  |
| `stops[].reason`   | ProductionDowntime | StopReason     |
| `stops[].note`     | ProductionDowntime | StopNotes      |
| `stops[].duration` | ProductionDowntime | StopDuration   |

`CreatedAt` is set by the server, not sent from the browser.

---

## 3. The four files that matter

You can ignore the rest. The flow lives entirely in these:

| File | Runs where | Job |
|---|---|---|
| `app/templates/index.html` | Browser | The UI markup — buttons, dropdowns, fields. Sent on `GET /`. |
| `app/static/js/terminal.js` | Browser | Click handlers, the timer, state, and the `fetch()` call to the server. |
| `app/routes.py` | Server | Two HTTP endpoints: `GET /` (serves the page) and `POST /sync_session` (saves the run). |
| `app/database.py` | Server | The SQL — `INSERT` into `ProductionSessions` and `ProductionDowntime`. |

---

## 4. Walkthrough — page load (the warm-up)

When the operator opens `http://localhost:5000/` in a browser:

1. **Browser sends** `GET /` to Flask.
2. **`app/routes.py:11`** — the `index()` function runs:
   ```python
   @bp.route("/")
   def index():
       return render_template("index.html")
   ```
3. **Flask reads** `app/templates/index.html`, replaces any `{{ url_for(...) }}`
   placeholders with real URLs (so the browser knows where to find
   `styles.css` and `terminal.js`), and sends the resulting HTML back.
4. **Browser parses** the HTML, then makes 2 follow-up `GET` requests:
   - `GET /static/css/styles.css`
   - `GET /static/js/terminal.js`
   Flask serves these straight from disk.
5. **Browser executes** `terminal.js`, which sets up the wall-clock and
   waits for the operator to click something.

That's the full page-load flow. Three HTTP requests, no SQL involvement.

---

## 5. Walkthrough — START → STOP → RESUME (no server involvement)

This is the surprising bit if you come from data: **most of the workflow
never touches the server.**

When the operator clicks **START RUN**:
- `app/templates/index.html:13` has `<button onclick="handleStart()">`
- That function lives in `app/static/js/terminal.js:30`:
  ```javascript
  function handleStart() {
      isRunning = true;
      currentSessionId = generateId();
      activeSeconds = 0;
      currentRunStops = [];
      // ... DOM updates to enable the stop section, show the timer ...
      startTimer();
  }
  ```
- All this happens **in the browser only**. Variables like
  `currentSessionId` and `currentRunStops` are JavaScript variables in the
  browser tab's memory — like a temp table that exists only in your session.

Same for **STOP** (`handleStop`, line 47) and **RESUME** (`handleResume`,
line 60). They update a JS array `currentRunStops` and toggle visual state.
**Nothing is sent to Flask. Nothing is written to SQLite.** If the operator
closes the tab now, that data is gone — it never existed on the server.

This is intentional: it matches the paper-form mental model. The run is only
"committed" when COMPLETE is pressed.

---

## 6. Walkthrough — COMPLETE & EXPORT (the full pipeline)

This is the one to understand. It's the only place all the layers connect.

### Step 1 — operator clicks COMPLETE & EXPORT

`app/templates/index.html` has `<button onclick="handleFinalComplete()">`.

### Step 2 — browser builds the JSON payload

`app/static/js/terminal.js:80-90`:
```javascript
const entry = {
    sessionId: currentSessionId,
    cat:      document.getElementById('category').value,
    run:      document.getElementById('run-no').value || 'N/A',
    order:    document.getElementById('order-no').value || 'N/A',
    style:    document.getElementById('style').value || 'N/A',
    duration: formatTime(activeSeconds),
    stops:    [...currentRunStops],
};
```

This is just a JavaScript object — no network involvement yet. Think of it
as building a row in pandas before calling `to_sql()`.

### Step 3 — browser sends it over HTTP

`app/static/js/terminal.js:92-96`:
```javascript
const response = await fetch('/sync_session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
});
```

`fetch()` is the browser's HTTP client — equivalent to `requests.post(...)`
in Python. The `body` is the JSON payload from §2, serialized to a string.

This is the **only** moment data crosses the browser/server boundary in this
whole flow.

### Step 4 — Flask receives the request

`app/routes.py:14-21`:
```python
@bp.route("/sync_session", methods=["POST"])
def sync_session():
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"status": "error", "message": "Invalid payload"}), 400

    if save_session(data):
        return jsonify({"status": "success", "message": "Session exported to SQLite"})
    return jsonify({"status": "error", "message": "Database write failed"}), 500
```

- `request.get_json()` parses the JSON body back into a Python dict.
- The `if not data` check is the boundary validation — the same defensive
  check you'd write at the start of any ETL job.
- It calls `save_session(data)` and returns success or error as JSON.

### Step 5 — `save_session()` writes to SQLite

`app/database.py:60-101`:
```python
def save_session(data: dict) -> bool:
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("INSERT INTO ProductionSessions ...", (...))
            for stop in data["stops"]:
                cursor.execute("INSERT INTO ProductionDowntime ...", (...))
            conn.commit()
            return True
    except sqlite3.Error as e:
        print(f"SQLite export error: {e}")
        return False
```

Two things to notice:

1. **Parameterized queries** (the `?` placeholders) — same idea as bind
   parameters in any DB driver. Never string-concatenate user input into SQL.
2. **One transaction** — the parent row and all child rows commit together,
   or none of them do. If you've used `BEGIN; ... COMMIT;` blocks in
   warehouse ETL, this is the same thing.

### Step 6 — JSON response flows back

Flask's `jsonify(...)` becomes a JSON HTTP response. Back in the browser:

`app/static/js/terminal.js:98-105`:
```javascript
const result = await response.json();
if (result.status === 'success') {
    alert('Run exported to SQL Server successfully.');
    location.reload();
} else {
    alert('SQL Export Failed: ' + result.message);
}
```

If success, the page reloads to a fresh state — same as truncating your
working table and starting over for the next batch.

---

## 7. End-to-end timeline (one diagram)

```
Browser                                   Flask (Python)             SQLite
  │                                            │                         │
  │  click COMPLETE                            │                         │
  │  build entry{} object                      │                         │
  │  JSON.stringify(entry)                     │                         │
  │  fetch POST /sync_session ──────────────▶  │                         │
  │                                            │  request.get_json()     │
  │                                            │  validate not empty     │
  │                                            │  save_session(data)     │
  │                                            │  ├─ INSERT sessions ──▶ │
  │                                            │  ├─ INSERT downtime ──▶ │
  │                                            │  └─ commit              │
  │  ◀──────── jsonify({status:"success"}) ──  │                         │
  │  alert("Run exported...")                  │                         │
  │  location.reload()                         │                         │
  │                                            │                         │
```

---

## 8. How to inspect each layer when debugging

You'll need this when something doesn't work. These are the data engineer
analogues for "did the row arrive at each stage?"

### 8.1 What is the browser sending?
Open Chrome → **F12** → **Network** tab → click COMPLETE.
- Click the `sync_session` row.
- **Headers** tab: shows the URL, method, status code.
- **Payload** tab: shows the exact JSON sent. Compare it to §2 above.
- **Response** tab: shows what Flask returned.

This is your "is the producer emitting the right schema?" check.

### 8.2 What is Flask seeing / doing?
Look at the terminal where `python run.py` is running. You'll see:
```
127.0.0.1 - - [06/May/2026 15:09:58] "POST /sync_session HTTP/1.1" 200 -
SQLite export successful for session TEST01
```
- HTTP `200` = success. `400` = bad payload. `500` = server crashed.
- The `print(...)` lines from `database.py` show up here.

This is your "is the consumer logging the right thing?" check.

### 8.3 What ended up in SQLite?
```powershell
.\.venv\Scripts\python.exe -c "import sqlite3; c=sqlite3.connect('data/oee.db'); print(c.execute('SELECT * FROM ProductionSessions').fetchall())"
```
Or use DB Browser for SQLite for a GUI view.

This is your final landing check — same as `SELECT * FROM target_table`
after the load.

---

## 9. Quick reference: where do I look when…?

| Symptom | Look here |
|---|---|
| Button does nothing | `app/static/js/terminal.js` — is the `onclick` wired? |
| Wrong field appears in the export | The `entry = {...}` block in `terminal.js` |
| `400 Invalid payload` in the console | The browser sent malformed JSON or empty body — check Network → Payload |
| `500 Database write failed` | Look at the Flask terminal — there's a `SQLite export error: ...` message with the real cause |
| Row missing in DB but no error | Check transaction wasn't rolled back. Inspect Flask terminal output. |
| Want to add a new field | (a) add to `entry` in JS, (b) add column to schema, (c) add to `INSERT` in `database.py` — all three or it won't work |

---

## 10. Concept dictionary (data person → web person)

| Data engineering term | Web equivalent in this app |
|---|---|
| Source system / producer | Browser (`terminal.js`) |
| Sink / consumer | Flask server (`routes.py`, `database.py`) |
| Transport (Kafka, SFTP, S3) | HTTP request |
| Row schema / contract | JSON payload shape (§2) |
| Stage table | The `entry` JS object before the POST |
| ETL job runner | The Flask `sync_session` function |
| Connection pool / driver | `sqlite3.connect()` in `database.py` |
| Atomic batch | The `with get_connection()` block (one transaction) |
| Bind parameters | The `?` placeholders in `cursor.execute(...)` |
| Pipeline log | Flask terminal output + `print()` statements |
| Lineage check | The mapping table in §2 (JSON field → SQL column) |

---

If something here is still fuzzy, point at the section number and I can
expand or add a working example.
