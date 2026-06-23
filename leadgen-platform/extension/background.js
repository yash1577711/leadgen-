// background.js — Service Worker (MV3)
'use strict';

let isRunning  = false;
let localQueue = [];
let currentJob = null;
let delayTimer = null;
let waTabId    = null;
const stats    = { sent: 0, failed: 0, notOnWa: 0, replies: 0 };

// ── Config / API ───────────────────────────────────────────────────────────────

async function getConfig() {
  const d = await chrome.storage.local.get(['waext_server', 'waext_token']);
  return { server: d.waext_server || '', token: d.waext_token || '' };
}

async function api(path, method = 'GET', body = null) {
  const { server, token } = await getConfig();
  if (!server || !token) throw new Error('Not logged in');
  const opts = {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${server}/api/v1${path}`, opts);
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

async function login(server, email, password) {
  const res = await fetch(`${server}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || 'Login failed');
  const token = data.data?.accessToken || data.data?.token;
  await chrome.storage.local.set({ waext_server: server, waext_token: token });
  return token;
}

// ── Queue ──────────────────────────────────────────────────────────────────────

async function fetchMorePending() {
  const res = await api('/extension/pending?limit=20');
  return res.success ? (res.data || []) : [];
}

async function getOrCreateWaTab() {
  if (waTabId) {
    try {
      const t = await chrome.tabs.get(waTabId);
      if (t && t.url && t.url.includes('web.whatsapp.com')) return t;
    } catch (_) {}
  }
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (tabs.length) { waTabId = tabs[0].id; return tabs[0]; }
  const tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com', active: false });
  waTabId = tab.id;
  return tab;
}

function randomDelay() {
  return 45000 + Math.floor(Math.random() * 60000); // 45–105 s
}

// ── Core send loop ─────────────────────────────────────────────────────────────

async function processNext() {
  if (!isRunning) return;

  if (localQueue.length === 0) {
    broadcastStatus('fetching');
    localQueue = await fetchMorePending().catch(() => []);
    if (localQueue.length === 0) {
      isRunning = false;
      broadcastStatus('done');
      return;
    }
  }

  currentJob = localQueue.shift();
  const rawPhone = currentJob.phone.replace(/\D/g, '');
  currentJob.chatPhone = rawPhone.length === 10 ? '91' + rawPhone : rawPhone;

  // Persist job so CONTENT_READY can resend if tab wasn't ready
  await chrome.storage.local.set({ waext_job: currentJob });
  broadcastStatus('sending');

  const tab = await getOrCreateWaTab().catch(async () => {
    const t = await chrome.tabs.create({ url: 'https://web.whatsapp.com', active: false });
    waTabId = t.id;
    return t;
  });

  // If content script isn't ready yet, CONTENT_READY will fire and resend via handleContentReady
  chrome.tabs.sendMessage(tab.id, { type: 'EXECUTE_SEND', job: currentJob }).catch(() => {});
}

// ── Message handlers ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {

    case 'SEND_SUCCESS':
      handleSendSuccess(msg.queueId);
      sendResponse({ ok: true });
      break;

    case 'SEND_FAIL':
      handleSendFail(msg.queueId, msg.error, msg.notOnWhatsapp);
      sendResponse({ ok: true });
      break;

    case 'REPLY_RECEIVED':
      handleReply(msg.phone, msg.message);
      sendResponse({ ok: true });
      break;

    case 'CONTENT_READY':
      // Content script just loaded — resend the current job if we have one
      // (handles "tab wasn't ready when EXECUTE_SEND was first sent" case)
      handleContentReady(sender.tab?.id);
      sendResponse({ ok: true });
      break;

    case 'CMD_LOGIN':
      login(msg.server, msg.email, msg.password)
        .then(() => sendResponse({ ok: true }))
        .catch((e) => sendResponse({ ok: false, error: e.message }));
      return true;

    case 'CMD_START':
      if (!isRunning) {
        isRunning = true;
        stats.sent = stats.failed = stats.notOnWa = stats.replies = 0;
        localQueue = [];
        processNext().catch(console.error);
      }
      sendResponse({ ok: true });
      break;

    case 'CMD_STOP':
      isRunning = false;
      if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
      currentJob = null;
      chrome.storage.local.remove('waext_job');
      broadcastStatus('stopped');
      sendResponse({ ok: true });
      break;

    case 'CMD_STATUS':
      getStatus().then(sendResponse);
      return true;

    default:
      break;
  }
});

async function handleContentReady(tabId) {
  if (!tabId || !isRunning) return;
  const data = await chrome.storage.local.get('waext_job');
  if (!data.waext_job) return;
  // Resend EXECUTE_SEND — content script will ignore it if already sending (isSending guard)
  chrome.tabs.sendMessage(tabId, { type: 'EXECUTE_SEND', job: data.waext_job }).catch(() => {});
}

async function handleSendSuccess(queueId) {
  stats.sent++;
  currentJob = null;
  await chrome.storage.local.remove('waext_job');
  await api('/extension/sent', 'POST', { queueId }).catch(console.error);
  broadcastStatus('waiting');
  if (!isRunning) return;
  delayTimer = setTimeout(() => processNext().catch(console.error), randomDelay());
}

async function handleSendFail(queueId, error, notOnWhatsapp) {
  if (notOnWhatsapp) stats.notOnWa++;
  else stats.failed++;
  currentJob = null;
  await chrome.storage.local.remove('waext_job');
  await api('/extension/failed', 'POST', { queueId, error, notOnWhatsapp }).catch(console.error);
  broadcastStatus('waiting');
  if (!isRunning) return;
  delayTimer = setTimeout(() => processNext().catch(console.error), 3000);
}

async function handleReply(phone, message) {
  stats.replies++;
  await api('/extension/reply', 'POST', { phone, message }).catch(console.error);
}

// ── Status ─────────────────────────────────────────────────────────────────────

function broadcastStatus(state) {
  chrome.runtime.sendMessage({
    type: 'STATUS_UPDATE',
    state,
    stats: { ...stats },
    currentPhone: currentJob?.phone || null,
    queueLeft: localQueue.length,
    running: isRunning,
  }).catch(() => {});
}

async function getStatus() {
  let serverStats = null;
  try { const r = await api('/extension/stats'); if (r.success) serverStats = r.data; } catch (_) {}
  const d = await chrome.storage.local.get(['waext_server', 'waext_token']);
  return {
    running: isRunning,
    stats: { ...stats },
    serverStats,
    currentPhone: currentJob?.phone || null,
    loggedIn: !!(d.waext_server && d.waext_token),
    server: d.waext_server || '',
  };
}
