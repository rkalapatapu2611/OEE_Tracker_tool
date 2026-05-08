// Run state. Persisted to localStorage on every state change so a refresh,
// kiosk reboot, or crashed tab does not lose the operator's shift.

const STATE_KEY = 'oee.runState.v1';
const LOG_KEY = 'oee.shiftLog.v1';
const QUEUE_KEY = 'oee.pendingExports.v1';
const DOWNTIME_WARN_MIN = 60;

let state = {
    isRunning: false,
    isStopped: false,
    sessionId: null,
    runStartedAt: null,        // epoch ms when the run started
    accumulatedActiveMs: 0,    // active ms before the current running segment
    segmentStartedAt: null,    // epoch ms when the current active segment began
    stopStartedAt: null,       // epoch ms when the current STOP began
    stops: [],
    fields: { category: 'Pattern', run: '', order: '', style: '' },
};

let shiftLog = loadJSON(LOG_KEY, []);
let pendingExports = loadJSON(QUEUE_KEY, []);
let exportInFlight = false;
let tickHandle = null;

// ---------- storage helpers ----------

function loadJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
        return fallback;
    }
}

function saveJSON(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        // localStorage full or disabled — best effort.
    }
}

function persistState() { saveJSON(STATE_KEY, state); }
function persistLog()   { saveJSON(LOG_KEY, shiftLog); }
function persistQueue() { saveJSON(QUEUE_KEY, pendingExports); }

// ---------- formatting ----------

function generateId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
    }
    return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return new Date(s * 1000).toISOString().substr(11, 8);
}

function activeSecondsNow() {
    let ms = state.accumulatedActiveMs;
    if (state.isRunning && !state.isStopped && state.segmentStartedAt) {
        ms += Date.now() - state.segmentStartedAt;
    }
    return Math.floor(ms / 1000);
}

function downSecondsNow() {
    if (!state.isStopped || !state.stopStartedAt) return 0;
    return Math.floor((Date.now() - state.stopStartedAt) / 1000);
}

// ---------- ticker ----------

setInterval(() => {
    document.getElementById('clock').innerText =
        new Date().toLocaleTimeString('en-US', { hour12: false });
}, 1000);

function startTicker() {
    if (tickHandle) return;
    tickHandle = setInterval(updateTimerDisplay, 500);
}

function stopTicker() {
    if (tickHandle) { clearInterval(tickHandle); tickHandle = null; }
}

function updateTimerDisplay() {
    const elapsed = document.getElementById('elapsed');
    if (state.isStopped) {
        const down = downSecondsNow();
        elapsed.innerText = formatTime(down);
        elapsed.classList.remove('text-emerald-600');
        elapsed.classList.add('text-rose-600');
        if (down >= DOWNTIME_WARN_MIN * 60 && !elapsed.dataset.warned) {
            elapsed.dataset.warned = '1';
        }
    } else {
        elapsed.innerText = formatTime(activeSecondsNow());
        elapsed.classList.remove('text-rose-600');
        elapsed.classList.add('text-emerald-600');
        delete elapsed.dataset.warned;
    }
}

// ---------- handlers ----------

function handleStart() {
    const cat = document.getElementById('category').value;
    const run = document.getElementById('run-no').value.trim();
    const order = document.getElementById('order-no').value.trim();
    const style = document.getElementById('style').value.trim();

    if (!run && !order) {
        alert('Please enter a Run # or Order # before starting.');
        document.getElementById('run-no').focus();
        return;
    }

    state = {
        isRunning: true,
        isStopped: false,
        sessionId: generateId(),
        runStartedAt: Date.now(),
        accumulatedActiveMs: 0,
        segmentStartedAt: Date.now(),
        stopStartedAt: null,
        stops: [],
        fields: { category: cat, run, order, style },
    };
    persistState();
    applyStateToDOM();
    startTicker();
}

function handleStop() {
    if (!state.isRunning || state.isStopped) return;
    // Bank the active segment.
    state.accumulatedActiveMs += Date.now() - state.segmentStartedAt;
    state.segmentStartedAt = null;
    state.isStopped = true;
    state.stopStartedAt = Date.now();
    persistState();
    applyStateToDOM();
}

function handleResume() {
    if (!state.isStopped) return;
    const downSec = downSecondsNow();
    state.stops.push({
        reason: document.getElementById('stop-reason').value,
        note: document.getElementById('comments').value || 'No note',
        duration: formatTime(downSec),
    });
    state.isStopped = false;
    state.stopStartedAt = null;
    state.segmentStartedAt = Date.now();
    document.getElementById('comments').value = '';
    persistState();
    applyStateToDOM();
}

async function handleFinalComplete() {
    if (exportInFlight) return;
    if (!confirm('Complete this run and export to SQLite?\n\nThis cannot be undone.')) return;

    if (state.isStopped) {
        const downSec = downSecondsNow();
        state.stops.push({
            reason: document.getElementById('stop-reason').value,
            note: document.getElementById('comments').value || 'Final Stop',
            duration: formatTime(downSec),
        });
        state.isStopped = false;
        state.stopStartedAt = null;
    } else if (state.segmentStartedAt) {
        state.accumulatedActiveMs += Date.now() - state.segmentStartedAt;
        state.segmentStartedAt = null;
    }

    const entry = {
        sessionId: state.sessionId,
        cat: state.fields.category,
        run: state.fields.run || 'N/A',
        order: state.fields.order || 'N/A',
        style: state.fields.style || 'N/A',
        duration: formatTime(activeSecondsNow()),
        stops: [...state.stops],
        completedAt: new Date().toISOString(),
    };

    pendingExports.push(entry);
    persistQueue();

    setExportButtonBusy(true);
    const ok = await flushPendingExports();
    setExportButtonBusy(false);

    if (ok) {
        shiftLog.unshift(entry);
        persistLog();
        renderShiftLog();
        resetForm();
    } else {
        alert(`Could not reach the server. The run is saved locally and will\nretry automatically on the next export attempt.\n\nQueued: ${pendingExports.length}`);
    }
}

function setExportButtonBusy(busy) {
    exportInFlight = busy;
    const btn = document.getElementById('complete-btn');
    if (!btn) return;
    if (busy) {
        btn.classList.add('opacity-50', 'pointer-events-none');
        btn.dataset.label = btn.innerText;
        btn.innerText = 'EXPORTING…';
    } else {
        btn.classList.remove('opacity-50', 'pointer-events-none');
        if (btn.dataset.label) btn.innerText = btn.dataset.label;
    }
}

async function flushPendingExports() {
    let allOk = true;
    while (pendingExports.length > 0) {
        const next = pendingExports[0];
        try {
            const response = await fetch('/sync_session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(next),
            });
            const result = await response.json().catch(() => ({}));
            if (response.ok && result.status === 'success') {
                pendingExports.shift();
                persistQueue();
            } else {
                // Server-side rejection (validation, duplicate). Drop the
                // entry so we don't loop forever on a bad payload.
                console.warn('sync_session rejected:', result);
                pendingExports.shift();
                persistQueue();
                allOk = false;
                alert(`Server rejected the run:\n${result.message || response.status}`);
            }
        } catch (e) {
            // Network error. Keep the queue intact for next try.
            allOk = false;
            break;
        }
    }
    return allOk;
}

// ---------- DOM sync ----------

function applyStateToDOM() {
    const startBtn = document.getElementById('start-btn');
    const sessionDisplay = document.getElementById('session-display');
    const activeTimer = document.getElementById('active-timer');
    const stopSection = document.getElementById('stop-section');
    const stopBtn = document.getElementById('stop-btn');
    const resumeControls = document.getElementById('resume-controls');
    const label = document.getElementById('status-label');

    if (state.isRunning) {
        startBtn.classList.add('opacity-30', 'pointer-events-none');
        sessionDisplay.innerText = `ID: ${state.sessionId}`;
        sessionDisplay.classList.remove('hidden');
        activeTimer.classList.remove('hidden');
        stopSection.classList.remove('opacity-50', 'pointer-events-none');

        document.getElementById('category').value = state.fields.category;
        document.getElementById('run-no').value = state.fields.run;
        document.getElementById('order-no').value = state.fields.order;
        document.getElementById('style').value = state.fields.style;

        if (state.isStopped) {
            label.className = 'text-[10px] font-black uppercase text-rose-600 px-2 py-0.5 bg-rose-100 rounded stop-badge';
            label.innerText = 'STOPPED';
            stopBtn.classList.add('hidden');
            resumeControls.classList.remove('hidden');
        } else {
            label.className = 'text-[10px] font-black uppercase text-emerald-600 px-2 py-0.5 bg-emerald-100 rounded';
            label.innerText = 'Running';
            stopBtn.classList.remove('hidden');
            resumeControls.classList.add('hidden');
        }
    } else {
        startBtn.classList.remove('opacity-30', 'pointer-events-none');
        sessionDisplay.innerText = 'ID: ---';
        sessionDisplay.classList.add('hidden');
        activeTimer.classList.add('hidden');
        stopSection.classList.add('opacity-50', 'pointer-events-none');
        stopBtn.classList.remove('hidden');
        resumeControls.classList.add('hidden');
    }
    updateTimerDisplay();
}

function resetForm() {
    state = {
        isRunning: false, isStopped: false, sessionId: null,
        runStartedAt: null, accumulatedActiveMs: 0, segmentStartedAt: null,
        stopStartedAt: null, stops: [],
        fields: { category: 'Pattern', run: '', order: '', style: '' },
    };
    persistState();
    stopTicker();

    document.getElementById('elapsed').innerText = '00:00:00';
    document.getElementById('comments').value = '';
    document.getElementById('run-no').value = '';
    document.getElementById('order-no').value = '';
    document.getElementById('style').value = '';
    applyStateToDOM();
}

// ---------- shift log rendering (XSS-safe) ----------

function renderShiftLog() {
    const list = document.getElementById('log-list');
    const empty = document.getElementById('log-empty');
    const count = document.getElementById('entry-count');
    const query = (document.getElementById('log-search').value || '').toLowerCase();

    const visible = shiftLog.filter(e =>
        !query ||
        (e.sessionId || '').toLowerCase().includes(query) ||
        (e.run || '').toLowerCase().includes(query) ||
        (e.order || '').toLowerCase().includes(query) ||
        (e.style || '').toLowerCase().includes(query) ||
        (e.cat || '').toLowerCase().includes(query)
    );

    count.innerText = `${shiftLog.length} ENTR${shiftLog.length === 1 ? 'Y' : 'IES'}`;
    empty.style.display = visible.length ? 'none' : '';

    while (list.firstChild) list.removeChild(list.firstChild);
    for (const e of visible) {
        list.appendChild(buildLogItem(e));
    }
}

function buildLogItem(e) {
    const li = document.createElement('li');
    li.className = 'border border-slate-200 rounded-xl p-3 hover:bg-slate-50';

    const top = document.createElement('div');
    top.className = 'flex justify-between items-baseline mb-1';
    const left = document.createElement('span');
    left.className = 'font-black text-sm text-slate-700';
    left.textContent = `${e.cat} · ${e.run}`;
    const right = document.createElement('span');
    right.className = 'mono text-[10px] text-slate-400';
    right.textContent = e.sessionId;
    top.append(left, right);

    const mid = document.createElement('div');
    mid.className = 'flex justify-between text-[11px] text-slate-500';
    const orderEl = document.createElement('span');
    orderEl.textContent = `Order ${e.order} · Style ${e.style}`;
    const dur = document.createElement('span');
    dur.className = 'mono font-bold text-emerald-600';
    dur.textContent = e.duration;
    mid.append(orderEl, dur);

    const stopsCount = (e.stops || []).length;
    const stopsEl = document.createElement('div');
    stopsEl.className = 'text-[10px] text-slate-400 mt-1';
    stopsEl.textContent = `${stopsCount} stop${stopsCount === 1 ? '' : 's'}`;

    li.append(top, mid, stopsEl);
    return li;
}

// ---------- CSV export ----------

function handleExportCsv() {
    if (!shiftLog.length) {
        alert('No shift log entries to export.');
        return;
    }
    const header = ['SessionId', 'Category', 'Run', 'Order', 'Style', 'Duration', 'CompletedAt', 'StopReason', 'StopNote', 'StopDuration'];
    const rows = [header.join(',')];
    for (const e of shiftLog) {
        if (!e.stops || e.stops.length === 0) {
            rows.push([e.sessionId, e.cat, e.run, e.order, e.style, e.duration, e.completedAt, '', '', ''].map(csvCell).join(','));
        } else {
            for (const s of e.stops) {
                rows.push([e.sessionId, e.cat, e.run, e.order, e.style, e.duration, e.completedAt, s.reason, s.note, s.duration].map(csvCell).join(','));
            }
        }
    }
    const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shift-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

function csvCell(v) {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------- bootstrap ----------

function rehydrate() {
    const saved = loadJSON(STATE_KEY, null);
    if (saved && saved.isRunning) {
        state = saved;
        applyStateToDOM();
        startTicker();
    } else {
        applyStateToDOM();
    }
    renderShiftLog();
    if (pendingExports.length > 0) {
        // Best-effort retry on load — don't block the UI.
        flushPendingExports().catch(() => {});
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('log-search').addEventListener('input', renderShiftLog);
    rehydrate();
});

window.addEventListener('beforeunload', (e) => {
    if (state.isRunning) {
        e.preventDefault();
        e.returnValue = '';
    }
});
