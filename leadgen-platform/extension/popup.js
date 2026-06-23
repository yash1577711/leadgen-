'use strict';

// ── Element refs ───────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const loginSection  = $('loginSection');
const mainSection   = $('mainSection');
const serverUrlInput = $('serverUrl');
const emailInput    = $('email');
const passwordInput = $('password');
const loginBtn      = $('loginBtn');
const loginError    = $('loginError');
const startBtn      = $('startBtn');
const stopBtn       = $('stopBtn');
const logoutBtn     = $('logoutBtn');
const statusBar     = $('statusBar');
const statusText    = $('statusText');
const statusDot     = $('statusDot');
const currentPhone  = $('currentPhone');
const currentPhoneVal = $('currentPhoneVal');
const statPending   = $('statPending');
const statSent      = $('statSent');
const statReplies   = $('statReplies');
const statFailed    = $('statFailed');

// ── State ──────────────────────────────────────────────────────────────────────
let running = false;

// ── Init ───────────────────────────────────────────────────────────────────────
async function init() {
  const { waext_server, waext_token } = await chrome.storage.local.get(['waext_server', 'waext_token']);
  if (waext_server && waext_token) {
    serverUrlInput.value = waext_server;
    showMain();
    await refreshStatus();
  } else {
    showLogin();
  }
}

function showLogin() {
  loginSection.classList.remove('hidden');
  mainSection.classList.add('hidden');
}

function showMain() {
  loginSection.classList.add('hidden');
  mainSection.classList.remove('hidden');
}

// ── Login ──────────────────────────────────────────────────────────────────────
loginBtn.addEventListener('click', async () => {
  const server   = serverUrlInput.value.trim().replace(/\/$/, '');
  const email    = emailInput.value.trim();
  const password = passwordInput.value;

  if (!server || !email || !password) {
    loginError.textContent = 'All fields required.';
    return;
  }

  loginBtn.disabled = true;
  loginBtn.textContent = 'Logging in…';
  loginError.textContent = '';

  const res = await chrome.runtime.sendMessage({ type: 'CMD_LOGIN', server, email, password });

  loginBtn.disabled = false;
  loginBtn.textContent = 'Login';

  if (res?.ok) {
    showMain();
    await refreshStatus();
  } else {
    loginError.textContent = res?.error || 'Login failed. Check credentials.';
  }
});

// Allow Enter key in password field
passwordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') loginBtn.click();
});

// ── Logout ─────────────────────────────────────────────────────────────────────
logoutBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CMD_STOP' });
  await chrome.storage.local.remove(['waext_token', 'waext_server', 'waext_current_job']);
  emailInput.value = '';
  passwordInput.value = '';
  showLogin();
});

// ── Start / Stop ───────────────────────────────────────────────────────────────
startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  await chrome.runtime.sendMessage({ type: 'CMD_START' });
  running = true;
  updateControls(true);
  startBtn.disabled = false;
});

stopBtn.addEventListener('click', async () => {
  stopBtn.disabled = true;
  await chrome.runtime.sendMessage({ type: 'CMD_STOP' });
  running = false;
  updateControls(false);
  setStatus('stopped', 'Stopped');
  stopBtn.disabled = false;
});

// ── Status polling ─────────────────────────────────────────────────────────────
async function refreshStatus() {
  const data = await chrome.runtime.sendMessage({ type: 'CMD_STATUS' }).catch(() => null);
  if (!data) return;

  running = data.running;
  updateControls(running);

  // Stats from local session
  const s = data.stats || {};
  statSent.textContent    = s.sent    ?? 0;
  statReplies.textContent = s.replies ?? 0;
  statFailed.textContent  = (s.failed ?? 0) + (s.notOnWa ?? 0);

  // Pending from server
  if (data.serverStats) {
    statPending.textContent = data.serverStats.pending ?? '—';
  }

  // Current phone
  if (data.currentPhone) {
    currentPhone.classList.remove('hidden');
    currentPhoneVal.textContent = data.currentPhone;
  } else {
    currentPhone.classList.add('hidden');
  }

  if (running) setStatus('sending', 'Running');
}

// Poll every 3 seconds while popup is open
setInterval(refreshStatus, 3000);

// Listen for live updates pushed by background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== 'STATUS_UPDATE') return;

  running = msg.running;
  updateControls(running);

  const s = msg.stats || {};
  statSent.textContent    = s.sent    ?? 0;
  statReplies.textContent = s.replies ?? 0;
  statFailed.textContent  = (s.failed ?? 0) + (s.notOnWa ?? 0);

  if (msg.currentPhone) {
    currentPhone.classList.remove('hidden');
    currentPhoneVal.textContent = msg.currentPhone;
  } else {
    currentPhone.classList.add('hidden');
  }

  // Derive status label
  const labels = {
    fetching: ['sending', 'Fetching queue…'],
    sending:  ['sending', `Sending to ${msg.currentPhone || '…'}`],
    waiting:  ['waiting', 'Waiting (anti-ban delay)…'],
    done:     ['done',    'Queue empty — done!'],
    stopped:  ['idle',    'Stopped'],
    idle:     ['idle',    'Idle'],
  };
  const [cls, text] = labels[msg.state] || ['idle', msg.state];
  setStatus(cls, text);
});

// ── Helpers ────────────────────────────────────────────────────────────────────
function updateControls(isRunning) {
  if (isRunning) {
    startBtn.classList.add('hidden');
    stopBtn.classList.remove('hidden');
  } else {
    startBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');
  }
}

function setStatus(cls, text) {
  statusBar.className = `status-bar status-${cls}`;
  statusText.textContent = text;

  const dotMap = {
    idle: 'grey', sending: 'green', waiting: 'yellow', done: 'green', stopped: 'grey', error: 'red',
  };
  statusDot.className = `dot dot-${dotMap[cls] || 'grey'}`;
}

// ── Boot ───────────────────────────────────────────────────────────────────────
init().catch(console.error);
