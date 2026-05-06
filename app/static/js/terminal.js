let isRunning = false;
let isStopped = false;
let activeSeconds = 0;
let timerInterval = null;
let currentSessionId = null;
let currentRunStops = [];
let stopStartTime = null;

setInterval(() => {
    document.getElementById('clock').innerText =
        new Date().toLocaleTimeString('en-US', { hour12: false });
}, 1000);

function generateId() {
    return Math.random().toString(36).substr(2, 6).toUpperCase();
}

function formatTime(s) {
    return new Date(s * 1000).toISOString().substr(11, 8);
}

function startTimer() {
    timerInterval = setInterval(() => {
        activeSeconds++;
        document.getElementById('elapsed').innerText = formatTime(activeSeconds);
    }, 1000);
}

function handleStart() {
    isRunning = true;
    currentSessionId = generateId();
    activeSeconds = 0;
    currentRunStops = [];

    document.getElementById('start-btn').classList.add('opacity-30', 'pointer-events-none');
    const sessionDisplay = document.getElementById('session-display');
    sessionDisplay.innerText = `ID: ${currentSessionId}`;
    sessionDisplay.classList.remove('hidden');
    document.getElementById('active-timer').classList.remove('hidden');
    document.getElementById('stop-section').classList.remove('opacity-50', 'pointer-events-none');

    startTimer();
}

function handleStop() {
    isStopped = true;
    clearInterval(timerInterval);
    stopStartTime = new Date();

    const label = document.getElementById('status-label');
    label.className = 'text-[10px] font-black uppercase text-rose-600 px-2 py-0.5 bg-rose-100 rounded stop-badge';
    label.innerText = 'STOPPED';

    document.getElementById('stop-btn').classList.add('hidden');
    document.getElementById('resume-controls').classList.remove('hidden');
}

function handleResume() {
    const downSeconds = Math.floor((new Date() - stopStartTime) / 1000);
    currentRunStops.push({
        reason: document.getElementById('stop-reason').value,
        note: document.getElementById('comments').value || 'No note',
        duration: formatTime(downSeconds),
    });

    isStopped = false;
    const label = document.getElementById('status-label');
    label.className = 'text-[10px] font-black uppercase text-emerald-600 px-2 py-0.5 bg-emerald-100 rounded';
    label.innerText = 'Running';

    document.getElementById('stop-btn').classList.remove('hidden');
    document.getElementById('resume-controls').classList.add('hidden');
    document.getElementById('comments').value = '';

    startTimer();
}

async function handleFinalComplete() {
    if (isStopped) {
        const downSeconds = Math.floor((new Date() - stopStartTime) / 1000);
        currentRunStops.push({
            reason: document.getElementById('stop-reason').value,
            note: document.getElementById('comments').value || 'Final Stop',
            duration: formatTime(downSeconds),
        });
    }

    const entry = {
        sessionId: currentSessionId,
        cat: document.getElementById('category').value,
        run: document.getElementById('run-no').value || 'N/A',
        order: document.getElementById('order-no').value || 'N/A',
        style: document.getElementById('style').value || 'N/A',
        duration: formatTime(activeSeconds),
        stops: [...currentRunStops],
    };

    try {
        const response = await fetch('/sync_session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(entry),
        });
        const result = await response.json();
        if (result.status === 'success') {
            alert('Run exported to SQL Server successfully.');
            location.reload();
        } else {
            alert('SQL Export Failed: ' + result.message);
        }
    } catch (e) {
        alert('Network error. Could not connect to Flask server.');
    }
}
