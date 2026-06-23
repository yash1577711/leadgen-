'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const logger  = require('../../config/logger');

// ── Reply classification ──────────────────────────────────────────────────────
const POSITIVE_KEYWORDS = [
  'yes', 'ok', 'okay', 'sure', 'interested', 'please', 'send', 'more info',
  'tell me', 'price', 'how much', 'call me', 'connect', 'ha ', 'haan', 'ji ',
  'batao', 'share', 'details', 'chahiye', 'bata', 'intrested', 'want',
];
const NEGATIVE_KEYWORDS = [
  'no', 'not interested', 'stop', "don't", 'dont', 'nahi', 'nhi',
  'mat bhejo', 'band karo', 'remove', 'block', 'spam', 'wrong number', 'galat',
  'mujhe nhi', 'nhi chahiye', 'not now', 'later',
];

function classifyReply(text) {
  const t = (text || '').toLowerCase();
  if (NEGATIVE_KEYWORDS.some((k) => t.includes(k))) return 'not_interested';
  if (POSITIVE_KEYWORDS.some((k) => t.includes(k))) return 'good_lead';
  return 'processing';
}

function formatChatId(phone) {
  const d = phone.replace(/\D/g, '');
  if (d.startsWith('91') && d.length === 12) return d + '@c.us';
  if (d.length === 10) return '91' + d + '@c.us';
  return d + '@c.us';
}

const DEFAULT_TEMPLATE = `Hello {businessName}! 👋

We came across your business listing and would love to connect.

We help businesses like yours reach more customers and grow faster.

Reply *YES* to know more, or *STOP* to opt out.

Thank you! 🙏`;

function buildMessage(lead, template) {
  return (template || DEFAULT_TEMPLATE)
    .replace('{businessName}', lead.businessName || 'there')
    .replace('{city}',         lead.city         || '')
    .replace('{category}',     lead.category     || '')
    .replace('{source}',       lead.source       || '');
}

// ── Service ───────────────────────────────────────────────────────────────────
class WhatsAppMultiService {
  constructor() {
    // instanceId → { client, status, qr, phone, _gen }
    // _gen: monotonic counter; each initInstance call gets a unique gen so
    // stale events from old clients are silently ignored.
    this._states          = new Map();
    this._draining        = false;
    this._sendLocks       = new Map();
    this._messageTemplate = DEFAULT_TEMPLATE;
  }

  _emit(event, payload) {
    if (global.io) global.io.emit(event, payload);
  }

  _getState(instanceId) {
    if (!this._states.has(instanceId)) {
      this._states.set(instanceId, { client: null, status: 'disconnected', qr: null, phone: null, _gen: 0 });
    }
    return this._states.get(instanceId);
  }

  // ── Init a WhatsApp client for one instance ───────────────────────────────
  async initInstance(instanceId) {
    const WhatsAppInstance = require('../../models/WhatsAppInstance.model');
    const state = this._getState(instanceId);

    if (['ready', 'initializing', 'authenticated'].includes(state.status)) return;

    // Bump generation — all event handlers created below capture this value.
    // Any event from a previous client will have a different gen and be ignored.
    const gen = (state._gen || 0) + 1;
    state._gen  = gen;
    state.status = 'initializing';
    state.qr     = null;

    // Destroy any lingering old client so it stops emitting events
    if (state.client) {
      const old = state.client;
      state.client = null;
      old.destroy().catch(() => {});
    }

    await WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'initializing', phone: null } });
    this._emit('whatsapp:status', { instanceId, status: 'initializing' });

    // Remove stale Chromium lock files that block re-launch after crash/restart
    try {
      const fs = require('fs');
      const { execSync } = require('child_process');
      const sessionRoot = `/app/whatsapp-sessions/${instanceId}/session`;
      ['SingletonLock', 'SingletonSocket', 'SingletonCookie'].forEach((f) => {
        const p = `${sessionRoot}/${f}`;
        try {
          if (fs.existsSync(p)) { fs.unlinkSync(p); logger.info(`[WA:${instanceId}] Removed stale ${f}`); }
        } catch (unlinkErr) {
          // fs.unlinkSync failed — force-remove via shell
          logger.warn(`[WA:${instanceId}] unlinkSync failed for ${f}: ${unlinkErr.message}, trying rm -f`);
          try { execSync(`rm -f "${p}"`); logger.info(`[WA:${instanceId}] rm -f removed stale ${f}`); } catch (_) {}
        }
      });
    } catch (_) {}

    const client = new Client({
      authStrategy: new LocalAuth({ dataPath: `/app/whatsapp-sessions/${instanceId}` }),
      puppeteer: {
        headless: true,
        args: [
          '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas', '--no-first-run', '--no-zygote', '--disable-gpu',
        ],
      },
    });

    // Guard: returns false if a newer initInstance() has already replaced this one
    const isCurrent = () => state._gen === gen;

    client.on('qr', async (qrString) => {
      if (!isCurrent()) return;
      state.status = 'qr_ready';
      try { state.qr = await qrcode.toDataURL(qrString); } catch (_) {}
      await WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'qr_ready' } });
      this._emit('whatsapp:qr', { instanceId, qr: state.qr, status: 'qr_ready' });
      logger.info(`[WA:${instanceId}] QR ready`);
    });

    client.on('authenticated', () => {
      if (!isCurrent()) return;
      state.status = 'authenticated';
      state.qr     = null;
      WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'authenticated' } }).catch(() => {});
      this._emit('whatsapp:status', { instanceId, status: 'authenticated' });
    });

    client.on('ready', async () => {
      if (!isCurrent()) return;
      state.status = 'ready';
      state.qr     = null;
      state.client = client; // ensure client reference is current after async init
      try {
        const info = await client.info;
        state.phone = info?.wid?.user || null;
      } catch (_) { state.phone = null; }

      await WhatsAppInstance.findOneAndUpdate(
        { instanceId },
        { $set: { status: 'ready', phone: state.phone } }
      );
      this._emit('whatsapp:ready', { instanceId, status: 'ready', phone: state.phone });
      logger.info(`[WA:${instanceId}] Ready — phone=${state.phone}`);

      // Drain queue 3 seconds after coming online
      setTimeout(() => this._drainQueue().catch(() => {}), 3000);
    });

    client.on('auth_failure', (msg) => {
      if (!isCurrent()) return;
      state.status = 'failed';
      state.client = null;
      WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'failed' } }).catch(() => {});
      this._emit('whatsapp:status', { instanceId, status: 'failed', error: msg });
      logger.error(`[WA:${instanceId}] Auth failed`);
    });

    client.on('disconnected', (reason) => {
      // If a newer client has already taken over, ignore this stale event
      if (!isCurrent()) return;
      state.status = 'disconnected';
      state.qr     = null;
      state.phone  = null;
      state.client = null;
      WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'disconnected', phone: null } }).catch(() => {});
      this._emit('whatsapp:disconnected', { instanceId, status: 'disconnected', reason });
      logger.warn(`[WA:${instanceId}] Disconnected — ${reason}`);
    });

    client.on('message_create', (msg) => {
      if (!isCurrent() || !msg.fromMe) return;
      logger.info(`[WA:${instanceId}] message_create fired — to=${msg.to} ack=${msg.ack} id=${msg.id && msg.id.id}`);
    });

    client.on('message_ack', (msg, ack) => {
      if (!isCurrent() || !msg.fromMe) return;
      // ack: 0=error, 1=sent(server), 2=delivered, 3=read
      logger.info(`[WA:${instanceId}] message_ack — to=${msg.to} ack=${ack}`);
    });

    client.on('message', async (msg) => {
      if (!isCurrent()) return;
      if (msg.isGroupMsg || msg.from === 'status@broadcast') return;

      const rawPhone   = msg.from.replace('@c.us', '').replace(/^91/, '');
      const leadStatus = classifyReply(msg.body);

      let lead = null;
      try {
        const Lead = require('../../models/Lead.model');
        lead = await Lead.findOne({
          $or: [
            { phone:    rawPhone },
            { phone:    '91' + rawPhone },
            { whatsapp: rawPhone },
            { whatsapp: '91' + rawPhone },
          ],
        });
        if (lead) {
          lead.status           = leadStatus;
          lead.lastResponseAt   = new Date();
          lead.lastResponseText = msg.body.slice(0, 500);
          await lead.save();
          logger.info(`[WA:${instanceId}] Lead updated from reply`, { leadId: lead._id, leadStatus });
        }
      } catch (e) {
        logger.error(`[WA:${instanceId}] reply update error`, { error: e.message });
      }

      this._emit('whatsapp:message', {
        instanceId,
        from:         rawPhone,
        body:         msg.body,
        timestamp:    msg.timestamp,
        leadStatus,
        leadId:       lead?._id        || null,
        businessName: lead?.businessName || null,
      });
    });

    // Assign client BEFORE initialize() so the ready/qr events can read it
    state.client = client;

    try {
      await client.initialize();
    } catch (e) {
      if (!isCurrent()) return; // superseded — ignore
      state.status = 'failed';
      state.client = null;
      WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'failed' } }).catch(() => {});
      this._emit('whatsapp:status', { instanceId, status: 'failed', error: e.message });
      logger.error(`[WA:${instanceId}] initialize() threw`, { error: e.message });
    }
  }

  async disconnectInstance(instanceId) {
    const WhatsAppInstance = require('../../models/WhatsAppInstance.model');
    const state = this._getState(instanceId);

    // Bump gen so any in-flight event handlers exit early
    state._gen = (state._gen || 0) + 1;

    if (state.client) {
      try { await state.client.destroy(); } catch (_) {}
    }
    state.client = null;
    state.status = 'disconnected';
    state.qr     = null;
    state.phone  = null;
    await WhatsAppInstance.findOneAndUpdate({ instanceId }, { $set: { status: 'disconnected', phone: null } });
    this._emit('whatsapp:disconnected', { instanceId, status: 'disconnected', reason: 'user_logout' });
  }

  // ── Send via a specific instance (serialised per-instance) ────────────────
  async sendDirect(instanceId, phone, message) {
    const state = this._getState(instanceId);
    if (state.status !== 'ready' || !state.client) {
      throw new Error(`Instance ${instanceId} not ready (${state.status}, client=${!!state.client})`);
    }
    // Serialise sends — no concurrent Puppeteer calls on the same instance
    const prev = this._sendLocks.get(instanceId) || Promise.resolve();
    const next = prev.then(async () => {
      if (state.status !== 'ready' || !state.client) {
        throw new Error(`Instance ${instanceId} went offline while waiting in send queue`);
      }
      const chatId = formatChatId(phone);

      // Verify the number is actually on WhatsApp before sending.
      // Sending to non-WA numbers wastes quota and raises spam score.
      const isOnWA = await state.client.isRegisteredUser(chatId).catch(() => false);
      if (!isOnWA) {
        throw new Error(`SKIP:NOT_ON_WHATSAPP:${phone}`);
      }

      const result = await state.client.sendMessage(chatId, message);
      const ack = result && result.ack;
      logger.info(`[WA:${instanceId}] sendMessage returned — id=${result && result.id && result.id.id} ack=${ack}`);

      // ack=-1 means WhatsApp server rejected the message (account banned/restricted).
      // Throw so the drain marks this as a failure and stops burning queue items.
      if (ack === -1) {
        throw new Error(`ACCOUNT_RESTRICTED:${instanceId} — WhatsApp rejected message (ack=-1). Account may be banned.`);
      }

      // Random human-like delay between messages: 45–120 seconds.
      // Tight fixed intervals are the #1 spam signal WhatsApp detects.
      const delay = 45000 + Math.floor(Math.random() * 75000);
      await new Promise((r) => setTimeout(r, delay));
      return result;
    });
    this._sendLocks.set(instanceId, next.catch(() => {}));
    return next;
  }

  // ── Pick the least-loaded ready instance, or queue if none ───────────────
  async sendToNextAvailable(leadId, phone, message) {
    const WhatsAppInstance = require('../../models/WhatsAppInstance.model');
    const WhatsAppQueue    = require('../../models/WhatsAppQueue.model');

    const dbInstances = await WhatsAppInstance
      .find({ isActive: true })
      .sort({ leadsCount: 1 })
      .lean();

    for (const inst of dbInstances) {
      const state = this._states.get(inst.instanceId);
      if (state?.status === 'ready' && state?.client) {
        try {
          await this.sendDirect(inst.instanceId, phone, message);
          await WhatsAppInstance.findOneAndUpdate(
            { instanceId: inst.instanceId },
            { $inc: { leadsCount: 1 } }
          );
          logger.info(`[WAOutreach] Sent to ${phone} via ${inst.instanceId}`);
          return { sent: true, instanceId: inst.instanceId };
        } catch (e) {
          logger.warn(`[WAOutreach] ${inst.instanceId} send failed: ${e.message} — trying next`);
        }
      }
    }

    await WhatsAppQueue.create({ leadId, phone, message });
    logger.info(`[WAOutreach] Queued message for ${phone} (no WA instance ready)`);
    return { sent: false, queued: true };
  }

  // ── Handle a freshly-scraped lead ─────────────────────────────────────────
  async handleNewLead(lead) {
    const phone = lead.whatsapp || lead.phone;
    if (!phone) return;

    const Lead = require('../../models/Lead.model');
    const msg  = buildMessage(lead, this._messageTemplate);
    const result = await this.sendToNextAvailable(lead._id, phone, msg);

    if (result.sent || result.queued) {
      await Lead.findByIdAndUpdate(lead._id, {
        $set: { status: 'processing', lastOutreachAt: new Date() },
        $inc: { outreachAttempts: 1 },
      });
    }
  }

  // ── Drain queue — routes to correct provider based on active mode ────────
  async _drainQueue() {
    if (this._draining) return;
    this._draining = true;
    try {
      const mode = await this._getOutreachMode();
      if (mode === 'off') return;
      if (mode === 'qr') {
        await this._drainViaQR();
      } else {
        await this._drainViaAPI(mode);
      }
    } finally {
      this._draining = false;
    }
  }

  async _getOutreachMode() {
    try {
      const AppSettings = require('../../models/AppSettings.model');
      const s = await AppSettings.findOne({ key: 'global' }).lean();
      return s?.whatsappMode || 'qr';
    } catch { return 'qr'; }
  }

  // QR mode: multi-instance send with human-like delays + daily cap
  async _drainViaQR() {
    const WhatsAppQueue    = require('../../models/WhatsAppQueue.model');
    const Lead             = require('../../models/Lead.model');
    const WhatsAppInstance = require('../../models/WhatsAppInstance.model');

    const DAILY_SEND_LIMIT = 80;
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const dailySentByInstance = {};

    const pending = await WhatsAppQueue.find({ status: 'pending', attempts: { $lt: 5 } }).limit(50).lean();
    if (!pending.length) return;
    logger.info(`[WAQueue] QR drain: ${pending.length} pending messages`);

    for (const item of pending) {
      const dbInstances = await WhatsAppInstance.find({ isActive: true }).sort({ leadsCount: 1 }).lean();
      let sent = false;
      for (const inst of dbInstances) {
        const state = this._states.get(inst.instanceId);
        if (state?.status !== 'ready' || !state?.client) continue;

        if (dailySentByInstance[inst.instanceId] === undefined) {
          dailySentByInstance[inst.instanceId] = await WhatsAppQueue.countDocuments({
            instanceId: inst.instanceId, status: 'sent', updatedAt: { $gte: startOfDay },
          });
        }
        if (dailySentByInstance[inst.instanceId] >= DAILY_SEND_LIMIT) {
          logger.warn(`[WAQueue] ${inst.instanceId} hit daily limit (${DAILY_SEND_LIMIT})`);
          continue;
        }

        try {
          await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'sending' } });
          logger.info(`[WAQueue] Sending to ${item.phone} via ${inst.instanceId}`);
          await this.sendDirect(inst.instanceId, item.phone, item.message);
          logger.info(`[WAQueue] SENT OK → ${item.phone} via ${inst.instanceId}`);
          await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'sent', instanceId: inst.instanceId } });
          await WhatsAppInstance.findOneAndUpdate({ instanceId: inst.instanceId }, { $inc: { leadsCount: 1 } });
          dailySentByInstance[inst.instanceId] = (dailySentByInstance[inst.instanceId] || 0) + 1;
          if (item.leadId) {
            await Lead.findByIdAndUpdate(item.leadId, { $set: { status: 'processing', lastOutreachAt: new Date() } });
          }
          sent = true;
          break;
        } catch (e) {
          if (e.message && e.message.startsWith('SKIP:NOT_ON_WHATSAPP')) {
            logger.info(`[WAQueue] SKIP not-on-WA → ${item.phone}`);
            await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'not_on_whatsapp', error: e.message } });
            if (item.leadId) await Lead.findByIdAndUpdate(item.leadId, { $set: { status: 'invalid' } });
            sent = true;
            break;
          }
          logger.warn(`[WAQueue] SEND FAIL → ${item.phone}: ${e.message}`);
          await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'pending', error: e.message }, $inc: { attempts: 1 } });
          logger.warn(`[WAQueue] QR send via ${inst.instanceId} failed: ${e.message}`);
        }
      }
      if (!sent) {
        const anyReady = [...this._states.values()].some((s) => s.status === 'ready' && s.client);
        if (!anyReady) break;
      }
    }
  }

  // WATI / AiSensy mode: pure HTTP, no instance management needed
  async _drainViaAPI(mode) {
    const WhatsAppQueue   = require('../../models/WhatsAppQueue.model');
    const Lead            = require('../../models/Lead.model');
    const WADispatcher    = require('./WhatsAppDispatcher');

    const pending = await WhatsAppQueue.find({ status: 'pending', attempts: { $lt: 5 } }).limit(20).lean();
    if (!pending.length) return;
    logger.info(`[WAQueue] ${mode.toUpperCase()} drain: ${pending.length} pending messages`);

    for (const item of pending) {
      try {
        await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'sending' } });
        await WADispatcher.send(item.leadId, item.phone, item.message);
        await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'sent', provider: mode } });
        if (item.leadId) {
          await Lead.findByIdAndUpdate(item.leadId, { $set: { status: 'processing', lastOutreachAt: new Date() } });
        }
        // Polite delay between API sends (2–4 seconds)
        await new Promise((r) => setTimeout(r, 2000 + Math.random() * 2000));
      } catch (e) {
        await WhatsAppQueue.findByIdAndUpdate(item._id, { $set: { status: 'pending', error: e.message }, $inc: { attempts: 1 } });
        logger.warn(`[WAQueue] ${mode} send failed: ${e.message}`);
      }
    }
  }

  // ── Periodic drain — runs every 2 min regardless of mode ─────────────────
  _startPeriodicDrain() {
    setInterval(() => {
      this._drainQueue().catch(() => {});
    }, 2 * 60 * 1000);
  }

  // ── State accessors ───────────────────────────────────────────────────────
  getState(instanceId) {
    const s = this._states.get(instanceId) || {};
    return { status: s.status || 'disconnected', qr: s.qr || null, phone: s.phone || null };
  }

  getAllStates() {
    const out = {};
    for (const [id, s] of this._states) {
      out[id] = { status: s.status, qr: s.qr, phone: s.phone };
    }
    return out;
  }

  async setTemplate(template) {
    this._messageTemplate = template || DEFAULT_TEMPLATE;
    try {
      const AppSettings = require('../../models/AppSettings.model');
      await AppSettings.findOneAndUpdate(
        { key: 'global' },
        { $set: { waMessageTemplate: this._messageTemplate } },
        { upsert: true }
      );
    } catch (e) {
      logger.warn('[WAMulti] Failed to persist template to DB', { error: e.message });
    }
  }

  getTemplate() {
    return this._messageTemplate;
  }

  // ── Restore sessions that were 'ready' in DB on boot ─────────────────────
  async restoreOnBoot() {
    try {
      // Load persisted template from DB
      try {
        const AppSettings = require('../../models/AppSettings.model');
        const settings = await AppSettings.findOne({ key: 'global' }).lean();
        if (settings?.waMessageTemplate) {
          this._messageTemplate = settings.waMessageTemplate;
          logger.info('[WAMulti] Loaded persisted message template from DB');
        }
      } catch (e) {
        logger.warn('[WAMulti] Could not load template from DB', { error: e.message });
      }

      const WhatsAppInstance = require('../../models/WhatsAppInstance.model');
      const fs = require('fs');

      // Reset stale in-progress states
      await WhatsAppInstance.updateMany(
        { status: { $in: ['initializing', 'qr_ready', 'authenticated'] } },
        { $set: { status: 'disconnected' } }
      );
      logger.info('[WAMulti] Stale initializing states reset on boot');

      // Reconnect ALL active instances that have session files on disk,
      // regardless of their DB status — sessions persist across container restarts.
      const allActiveInstances = await WhatsAppInstance.find({ isActive: true }).lean();

      const instancesWithSessions = allActiveInstances.filter((inst) => {
        const sessionDir = `/app/whatsapp-sessions/${inst.instanceId}`;
        const hasSession = fs.existsSync(sessionDir);
        if (!hasSession) {
          logger.warn(`[WAMulti] No session files for ${inst.instanceId} — skipping auto-reconnect`);
        }
        return hasSession;
      });

      // Pre-clear ALL Chrome lock files before any reconnect attempt
      try {
        const { execSync } = require('child_process');
        execSync('find /app/whatsapp-sessions -name "SingletonLock" -o -name "SingletonSocket" -o -name "SingletonCookie" | xargs rm -f 2>/dev/null || true');
        logger.info('[WAMulti] Pre-cleared all stale Chrome lock files on boot');
      } catch (_) {}

      for (let i = 0; i < instancesWithSessions.length; i++) {
        const inst = instancesWithSessions[i];
        const sessionDir = `/app/whatsapp-sessions/${inst.instanceId}`;
        if (!fs.existsSync(sessionDir)) {
          continue;
        }
        const delay = i * 12000;
        setTimeout(() => {
          logger.info(`[WAMulti] Auto-reconnecting ${inst.instanceId} (session files found)`);
          this.initInstance(inst.instanceId).catch((e) => {
            logger.warn(`[WAMulti] Auto-reconnect failed for ${inst.instanceId}: ${e.message}`);
          });
        }, delay);
      }

      if (instancesWithSessions.length > 0) {
        logger.info(`[WAMulti] Scheduled auto-reconnect for ${instancesWithSessions.length} instance(s) with saved sessions`);
      }

      // Start the 2-minute safety drain loop
      this._startPeriodicDrain();
    } catch (e) {
      logger.warn('[WAMulti] restoreOnBoot error', { error: e.message });
    }
  }
}

module.exports = new WhatsAppMultiService();
