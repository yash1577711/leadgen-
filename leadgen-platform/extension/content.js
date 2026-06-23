// content.js — runs on web.whatsapp.com
'use strict';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// isSending is set synchronously (before any await) so EXECUTE_SEND messages
// that arrive while we're mid-send are safely ignored.
let isSending = false;

let replyObserver = null;
const knownMsgIds = new Set();

// ── Wait for element ───────────────────────────────────────────────────────────

async function waitFor(sels, ms = 20000) {
  const list = Array.isArray(sels) ? sels : [sels];
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    for (const s of list) {
      const el = document.querySelector(s);
      if (el) return el;
    }
    await sleep(300);
  }
  return null;
}

// ── NOT_ON_WHATSAPP detection ──────────────────────────────────────────────────

function isNotOnWA() {
  const t = (document.body.innerText || '').toLowerCase();
  return (
    t.includes('phone number shared via url is invalid') ||
    t.includes('not a valid phone number') ||
    t.includes('invalid phone number') ||
    t.includes("doesn't have a whatsapp account") ||
    t.includes("doesn't have whatsapp") ||
    t.includes('link is not valid') ||
    t.includes('check the phone number')
  );
}

// ── Type text into WhatsApp contenteditable ────────────────────────────────────
// Paste / execCommand alone doesn't trigger WA's React onChange reliably.
// Char-by-char keydown + insertText + input event is the only reliable method.

async function typeText(el, text) {
  el.focus();
  await sleep(150);
  document.execCommand('selectAll', false, null);
  document.execCommand('delete',    false, null);
  for (const c of text) {
    el.dispatchEvent(new KeyboardEvent('keydown',  { key: c, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keypress', { key: c, bubbles: true }));
    document.execCommand('insertText', false, c);
    el.dispatchEvent(new InputEvent('input', { data: c, inputType: 'insertText', bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup',    { key: c, bubbles: true }));
    await sleep(8);
  }
  await sleep(350);
  return el.textContent.trim().length > 0;
}

// ── Click the send button ──────────────────────────────────────────────────────

function clickSend(input) {
  const sels = [
    '[data-testid="send"]',
    'button[data-tab="11"]',
    'button[aria-label="Send"]',
    'button[aria-label="Send Message"]',
    'span[data-icon="send"]',
    '[data-icon="send"]',
  ];
  for (const s of sels) {
    const btn = document.querySelector(s);
    if (btn) { (btn.closest('button') || btn).click(); return; }
  }
  // Fallback — Enter key
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
}

// ── Core: execute the pending send after page load ─────────────────────────────

async function executePendingSend() {
  // Guard set synchronously before any await so concurrent EXECUTE_SEND messages
  // see isSending=true and exit without navigating again.
  if (isSending) return;
  isSending = true;

  let job = null;
  try {
    const data = await chrome.storage.local.get('waext_pending');
    job = data.waext_pending;
    if (!job) { isSending = false; return; }  // No pending job — nothing to do

    // Wait for WA to finish rendering
    if (!await waitFor('#app', 20000)) throw new Error('WhatsApp did not load in 20s');
    await sleep(3000);

    // First check: did WA report this number isn't on WhatsApp?
    if (isNotOnWA()) {
      await chrome.storage.local.remove('waext_pending');
      isSending = false;
      chrome.runtime.sendMessage({ type: 'SEND_FAIL', queueId: job.queueId, error: 'NOT_ON_WHATSAPP', notOnWhatsapp: true }).catch(() => {});
      return;
    }

    // Find the message compose box (bottom input area)
    const composeSels = [
      '[data-testid="conversation-compose-box-input"]',
      'div[contenteditable="true"][data-tab="10"]',
      'div[contenteditable="true"][data-tab="1"]',
      'footer div[contenteditable="true"]',
      'div[contenteditable="true"][class*="selectable-text"]',
    ];
    let input = await waitFor(composeSels, 10000);

    // If still no input: check if WA is showing a "Start chat" / confirmation button
    if (!input) {
      if (isNotOnWA()) {
        await chrome.storage.local.remove('waext_pending');
        isSending = false;
        chrome.runtime.sendMessage({ type: 'SEND_FAIL', queueId: job.queueId, error: 'NOT_ON_WHATSAPP', notOnWhatsapp: true }).catch(() => {});
        return;
      }
      // Try clicking any "open chat" button WA might show for new contacts
      const openBtns = document.querySelectorAll('div[role="button"], span[role="button"], button');
      for (const btn of openBtns) {
        const label = (btn.textContent || btn.getAttribute('aria-label') || '').toLowerCase();
        if (label.includes('message') || label.includes('start') || label.includes('chat') || label.includes('open')) {
          btn.click();
          await sleep(1500);
          break;
        }
      }
      input = await waitFor(composeSels, 8000);
    }

    if (!input) {
      await chrome.storage.local.remove('waext_pending');
      isSending = false;
      // Treat "chat box never appeared" as likely not-on-WA (WA sometimes just shows nothing)
      chrome.runtime.sendMessage({ type: 'SEND_FAIL', queueId: job.queueId, error: 'Compose box not found', notOnWhatsapp: true }).catch(() => {});
      return;
    }

    // Type the message
    const typed = await typeText(input, job.message);
    if (!typed) throw new Error('Failed to type message — input stayed empty');

    await sleep(400);
    clickSend(input);
    await sleep(1500);

    // If text still in box, retry send
    if (input.textContent.trim().length > 0) {
      clickSend(input);
      await sleep(800);
    }

    await chrome.storage.local.remove('waext_pending');
    isSending = false;
    chrome.runtime.sendMessage({ type: 'SEND_SUCCESS', queueId: job.queueId }).catch(() => {});

  } catch (e) {
    await chrome.storage.local.remove('waext_pending').catch(() => {});
    isSending = false;
    if (job) {
      chrome.runtime.sendMessage({ type: 'SEND_FAIL', queueId: job.queueId, error: e.message, notOnWhatsapp: false }).catch(() => {});
    }
  }
}

// ── Message listener ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'EXECUTE_SEND') {
    // Ignore if already mid-send (isSending was set synchronously in executePendingSend)
    if (isSending) { sendResponse({ ok: true }); return; }

    const job = msg.job;
    const raw = job.phone.replace(/\D/g, '');
    const phone = raw.length === 10 ? '91' + raw : raw;

    // Store job THEN navigate — executePendingSend() picks it up after the page reloads
    chrome.storage.local.set({ waext_pending: { ...job, chatPhone: phone } }).then(() => {
      window.location.href = `https://web.whatsapp.com/send?phone=${phone}`;
    });
    sendResponse({ ok: true });
  }
});

// ── Reply monitoring ───────────────────────────────────────────────────────────

function startReplyMonitor() {
  if (replyObserver) replyObserver.disconnect();
  const root = document.querySelector('#main') || document.body;
  replyObserver = new MutationObserver(muts => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        let msgEl = null;
        for (const s of ['.message-in', 'div[class*="message-in"]']) {
          if (node.matches?.(s)) { msgEl = node; break; }
          const f = node.querySelector?.(s); if (f) { msgEl = f; break; }
        }
        if (!msgEl) continue;
        const te = msgEl.querySelector('.copyable-text,[class*="copyable-text"],span[class*="selectable-text"]');
        const text = te?.textContent?.trim();
        if (!text) continue;
        const id = msgEl.getAttribute('data-id') || text.slice(0, 30);
        if (knownMsgIds.has(id)) continue;
        knownMsgIds.add(id);
        const phone = window.location.href.match(/phone=(\d+)/)?.[1];
        if (!phone) continue;
        chrome.runtime.sendMessage({ type: 'REPLY_RECEIVED', phone, message: text }).catch(() => {});
      }
    }
  });
  replyObserver.observe(root, { childList: true, subtree: true });
}

// ── Init (runs on every page load) ────────────────────────────────────────────

async function init() {
  await waitFor('#app', 20000);
  await sleep(500);
  startReplyMonitor();
  // Tell background the content script is ready (so it can resend EXECUTE_SEND
  // if the tab wasn't loaded when the job first arrived)
  chrome.runtime.sendMessage({ type: 'CONTENT_READY' }).catch(() => {});
  // Also try to execute any job that was stored before navigation
  executePendingSend().catch(console.error);
}

init().catch(console.error);
