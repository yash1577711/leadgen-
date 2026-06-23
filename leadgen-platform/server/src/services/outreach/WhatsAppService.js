'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const logger  = require('../../config/logger');
const env     = require('../../config/env');

const STATUS = {
  INITIALIZING:  'initializing',
  QR_READY:      'qr_ready',
  AUTHENTICATED: 'authenticated',
  READY:         'ready',
  DISCONNECTED:  'disconnected',
  FAILED:        'failed',
};

// Keywords for reply classification
const POSITIVE_KEYWORDS = ['yes', 'ok', 'okay', 'sure', 'interested', 'please', 'send', 'more info',
  'tell me', 'price', 'how much', 'call me', 'connect', 'ha ', 'haan', 'ji ', 'batao', 'share', 'details'];
const NEGATIVE_KEYWORDS = ['no', 'not interested', 'stop', "don't", 'dont', 'nahi', 'nhi',
  'mat bhejo', 'band karo', 'remove', 'block', 'spam', 'wrong number', 'galat'];

function classifyReply(text) {
  const t = (text || '').toLowerCase();
  if (NEGATIVE_KEYWORDS.some((k) => t.includes(k))) return 'not_interested';
  if (POSITIVE_KEYWORDS.some((k) => t.includes(k))) return 'interested';
  return 'contacted'; // reply received but intent unclear — still mark as contacted
}

class WhatsAppService {
  constructor() {
    this._client          = null;
    this._status          = STATUS.DISCONNECTED;
    this._qrBase64        = null;
    this._phone           = null;
    this._messageHandlers = [];
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  async initialize() {
    if (this._client && this._status === STATUS.READY) {
      logger.info('[WhatsAppService] Already ready');
      return;
    }
    if (this._status === STATUS.INITIALIZING) {
      logger.info('[WhatsAppService] Already initializing');
      return;
    }

    this._status = STATUS.INITIALIZING;
    this._emit('whatsapp:status', { status: this._status });

    this._client = new Client({
      authStrategy: new LocalAuth({
        dataPath: env.WHATSAPP_SESSION_PATH || '/app/whatsapp-session',
      }),
      puppeteer: {
        headless: true,
        args: [
          '--no-sandbox', '--disable-setuid-sandbox',
          '--disable-dev-shm-usage', '--disable-accelerated-2d-canvas',
          '--no-first-run', '--no-zygote', '--disable-gpu',
        ],
      },
    });

    this._client.on('qr', async (qrString) => {
      this._status = STATUS.QR_READY;
      logger.info('[WhatsAppService] QR ready — waiting for scan');
      try {
        this._qrBase64 = await qrcode.toDataURL(qrString);
        this._emit('whatsapp:qr', { qr: this._qrBase64, status: this._status });
      } catch (e) {
        logger.error('[WhatsAppService] QR convert error', { error: e.message });
      }
    });

    this._client.on('authenticated', () => {
      this._status   = STATUS.AUTHENTICATED;
      this._qrBase64 = null;
      logger.info('[WhatsAppService] Authenticated');
      this._emit('whatsapp:status', { status: this._status });
    });

    this._client.on('ready', async () => {
      this._status = STATUS.READY;
      try {
        const info = await this._client.info;
        this._phone = info ? info.wid.user : null;
      } catch (_) { this._phone = null; }
      logger.info('[WhatsAppService] Ready', { phone: this._phone });
      this._emit('whatsapp:ready', { status: this._status, phone: this._phone });
    });

    this._client.on('auth_failure', (msg) => {
      this._status = STATUS.FAILED;
      logger.error('[WhatsAppService] Auth failed', { msg });
      this._emit('whatsapp:status', { status: this._status, error: msg });
    });

    this._client.on('disconnected', (reason) => {
      this._status   = STATUS.DISCONNECTED;
      this._qrBase64 = null;
      this._phone    = null;
      logger.warn('[WhatsAppService] Disconnected', { reason });
      this._emit('whatsapp:disconnected', { status: this._status, reason });
    });

    this._client.on('message', async (msg) => {
      // Only handle messages from real contacts (not group, not status)
      if (msg.isGroupMsg || msg.from === 'status@broadcast') return;

      const rawPhone = msg.from.replace('@c.us', '').replace(/^91/, '');
      logger.info('[WhatsAppService] Incoming message', { from: rawPhone, body: msg.body.slice(0, 80) });

      const leadStatus = classifyReply(msg.body);

      // Try to find matching lead and update it
      let lead = null;
      try {
        const Lead = require('../../models/Lead.model');
        lead = await Lead.findOne({
          $or: [
            { phone: rawPhone },
            { phone: '91' + rawPhone },
            { whatsapp: rawPhone },
            { whatsapp: '91' + rawPhone },
          ],
        });
        if (lead) {
          lead.status          = leadStatus;
          lead.lastResponseAt  = new Date();
          lead.lastResponseText = msg.body.slice(0, 500);
          await lead.save();
          logger.info('[WhatsAppService] Lead updated from reply', {
            leadId: lead._id, status: leadStatus,
          });
        }
      } catch (e) {
        logger.error('[WhatsAppService] Failed to update lead from reply', { error: e.message });
      }

      this._emit('whatsapp:message', {
        from:         rawPhone,
        body:         msg.body,
        timestamp:    msg.timestamp,
        leadStatus,
        leadId:       lead ? lead._id : null,
        businessName: lead ? lead.businessName : null,
      });

      for (const h of this._messageHandlers) {
        try { h(msg, lead); } catch (e) { /* ignore handler errors */ }
      }
    });

    try {
      await this._client.initialize();
    } catch (e) {
      this._status = STATUS.FAILED;
      this._emit('whatsapp:status', { status: this._status, error: e.message });
      logger.error('[WhatsAppService] initialize() threw', { error: e.message });
    }
  }

  async disconnect() {
    if (this._client) {
      try {
        await this._client.destroy();
      } catch (e) {
        logger.warn('[WhatsAppService] destroy() error', { error: e.message });
      }
      this._client   = null;
      this._status   = STATUS.DISCONNECTED;
      this._qrBase64 = null;
      this._phone    = null;
      this._emit('whatsapp:disconnected', { status: this._status, reason: 'user_logout' });
    }
  }

  async sendMessage(to, message) {
    if (this._status !== STATUS.READY) {
      throw new Error('WhatsApp not connected (status: ' + this._status + ')');
    }
    const chatId = this._formatChatId(to);
    const result = await this._client.sendMessage(chatId, message);
    logger.info('[WhatsAppService] Sent', { to: chatId, msgId: result.id.id });
    return { id: result.id.id, timestamp: result.timestamp };
  }

  getQR()     { return this._qrBase64; }
  getStatus() { return this._status; }
  getPhone()  { return this._phone; }

  onMessage(cb) {
    if (typeof cb === 'function') this._messageHandlers.push(cb);
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  _emit(event, payload) {
    const io = global.io;
    if (io) io.emit(event, payload);
  }

  _formatChatId(phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.startsWith('91') && digits.length === 12) return digits + '@c.us';
    if (digits.length === 10) return '91' + digits + '@c.us';
    return digits + '@c.us';
  }
}

module.exports = new WhatsAppService();
