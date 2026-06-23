'use strict';

/**
 * WhatsAppDispatcher
 *
 * Single routing layer for all WhatsApp outreach sends.
 * Reads the active mode from AppSettings (MongoDB) and forwards sends
 * to the correct provider. Enforces that only ONE mode is active at a time.
 *
 * Modes:
 *   'qr'      → Manual QR via whatsapp-web.js (WhatsAppMultiService)
 *   'wati'    → WATI HTTP API (official, template-based)
 *   'aisensy' → AiSensy HTTP API (official, campaign-based)
 *   'off'     → All sending disabled
 */

const logger = require('../../config/logger');

class WhatsAppDispatcher {
  // ── Mode management ──────────────────────────────────────────────────────────

  async getMode() {
    try {
      const AppSettings = require('../../models/AppSettings.model');
      const s = await AppSettings.findOne({ key: 'global' }).lean();
      return s?.whatsappMode || 'qr';
    } catch {
      return 'qr';
    }
  }

  async setMode(mode) {
    const VALID = ['qr', 'wati', 'aisensy', 'off'];
    if (!VALID.includes(mode)) throw new Error(`Invalid mode "${mode}". Valid: ${VALID.join(', ')}`);
    const AppSettings = require('../../models/AppSettings.model');
    await AppSettings.findOneAndUpdate(
      { key: 'global' },
      { $set: { whatsappMode: mode } },
      { upsert: true }
    );
    logger.info(`[WADispatcher] Mode set to: ${mode}`);
  }

  async getSettings() {
    try {
      const AppSettings = require('../../models/AppSettings.model');
      return (await AppSettings.findOne({ key: 'global' }).lean()) || {};
    } catch {
      return {};
    }
  }

  async saveWatiConfig({ apiEndpoint, accessToken, templateName }) {
    const AppSettings = require('../../models/AppSettings.model');
    const update = {};
    if (apiEndpoint  !== undefined) update.watiApiEndpoint  = apiEndpoint;
    if (accessToken  !== undefined) update.watiAccessToken  = accessToken;
    if (templateName !== undefined) update.watiTemplateName = templateName;
    await AppSettings.findOneAndUpdate({ key: 'global' }, { $set: update }, { upsert: true });
  }

  async saveAiSensyConfig({ apiKey, campaignName, userName }) {
    const AppSettings = require('../../models/AppSettings.model');
    const update = {};
    if (apiKey       !== undefined) update.aisensyApiKey       = apiKey;
    if (campaignName !== undefined) update.aisensyCampaignName = campaignName;
    if (userName     !== undefined) update.aisensyUserName     = userName;
    await AppSettings.findOneAndUpdate({ key: 'global' }, { $set: update }, { upsert: true });
  }

  // ── Send ─────────────────────────────────────────────────────────────────────

  /**
   * Route a single send to the active provider.
   * Returns { sent, queued?, provider, reason? }
   */
  async send(leadId, phone, message) {
    const mode = await this.getMode();
    const env  = require('../../config/env');

    if (mode === 'off') {
      return { sent: false, reason: 'WhatsApp outreach is disabled (mode=off)' };
    }

    if (mode === 'wati') {
      const WatiService = require('./WatiService');
      const s = await this.getSettings();

      // WATI templates use {{1}} as a short param (usually business name).
      // The full QR outreach message is too long for a template variable.
      // Look up the lead to get the businessName; fall back to phone if missing.
      let templateParam = phone;
      if (leadId) {
        try {
          const Lead = require('../../models/Lead.model');
          const lead = await Lead.findById(leadId).lean();
          if (lead?.businessName) templateParam = lead.businessName;
        } catch (_) {}
      }

      await WatiService.sendMessage(phone, templateParam, {
        _apiEndpoint: s.watiApiEndpoint  || env.WATI_API_ENDPOINT  || null,
        _accessToken: s.watiAccessToken  || env.WATI_ACCESS_TOKEN  || null,
        templateName: s.watiTemplateName || env.WATI_TEMPLATE_NAME || null,
      });
      return { sent: true, provider: 'wati' };
    }

    if (mode === 'aisensy') {
      const AiSensyService = require('./AiSensyService');
      const s = await this.getSettings();

      // AiSensy uses {{1}} for the recipient's name in campaign templates.
      let recipientName = 'Seller';
      if (leadId) {
        try {
          const Lead = require('../../models/Lead.model');
          const lead = await Lead.findById(leadId).lean();
          if (lead?.businessName) recipientName = lead.businessName;
        } catch (_) {}
      }

      await AiSensyService.sendMessage(phone, message, {
        _apiKey:       s.aisensyApiKey       || env.AISENSY_API_KEY       || null,
        campaignName:  s.aisensyCampaignName || env.AISENSY_CAMPAIGN_NAME || null,
        userName:      recipientName,
      });
      return { sent: true, provider: 'aisensy' };
    }

    // QR mode — handled by WhatsAppMultiService
    const WAMulti = require('./WhatsAppMultiService');
    return WAMulti.sendToNextAvailable(leadId, phone, message);
  }

  // ── Status ───────────────────────────────────────────────────────────────────

  async getAllStatus() {
    const [mode, s] = await Promise.all([this.getMode(), this.getSettings()]);
    const env = require('../../config/env');

    const WAMulti = require('./WhatsAppMultiService');
    const WhatsAppInstance = require('../../models/WhatsAppInstance.model');
    const [instances, queue] = await Promise.all([
      WhatsAppInstance.find({ isActive: true }).lean().catch(() => []),
      require('../../models/WhatsAppQueue.model').aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]).catch(() => []),
    ]);
    const states = WAMulti.getAllStates();
    const connectedQr = instances.filter((i) => states[i.instanceId]?.status === 'ready').length;

    const queueMap = {};
    for (const q of queue) queueMap[q._id] = q.count;

    const watiEndpoint   = s.watiApiEndpoint  || env.WATI_API_ENDPOINT  || '';
    const watiToken      = s.watiAccessToken  || env.WATI_ACCESS_TOKEN  || '';
    const watiTemplate   = s.watiTemplateName || env.WATI_TEMPLATE_NAME || '';
    const aisensyKey     = s.aisensyApiKey       || env.AISENSY_API_KEY       || '';
    const aisensyCampaign = s.aisensyCampaignName || env.AISENSY_CAMPAIGN_NAME || '';

    return {
      activeMode: mode,
      queue: {
        pending: queueMap.pending || 0,
        sent:    queueMap.sent    || 0,
        failed:  queueMap.failed  || 0,
      },
      qr: {
        instanceCount:  instances.length,
        connectedCount: connectedQr,
        configured: instances.length > 0,
        instances: instances.map((i) => ({
          instanceId: i.instanceId,
          name:       i.name,
          status:     states[i.instanceId]?.status || i.status || 'disconnected',
          phone:      states[i.instanceId]?.phone  || i.phone  || null,
          leadsCount: i.leadsCount || 0,
        })),
      },
      wati: {
        configured:  !!(watiEndpoint && watiToken && watiTemplate),
        hasEndpoint: !!watiEndpoint,
        hasToken:    !!watiToken,
        hasTemplate: !!watiTemplate,
        templateName: watiTemplate,
        // Never expose raw token — show masked version only
        endpointHint: watiEndpoint ? watiEndpoint.slice(0, 40) + '…' : '',
        // DB values (for pre-filling the form; token is masked)
        dbEndpoint:  s.watiApiEndpoint  || '',
        dbTemplate:  s.watiTemplateName || '',
      },
      aisensy: {
        configured:   !!(aisensyKey && aisensyCampaign),
        hasApiKey:    !!aisensyKey,
        hasCampaign:  !!aisensyCampaign,
        campaignName: aisensyCampaign,
        userName:     s.aisensyUserName || env.AISENSY_USER_NAME || '',
        // DB values for pre-filling the form
        dbCampaign: s.aisensyCampaignName || '',
        dbUserName: s.aisensyUserName     || '',
      },
    };
  }
}

module.exports = new WhatsAppDispatcher();
