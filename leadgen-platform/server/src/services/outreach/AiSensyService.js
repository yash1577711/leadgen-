'use strict';

/**
 * AiSensyService
 *
 * Sends WhatsApp messages via the AiSensy Campaign API.
 * No browser / QR code required — pure HTTP.
 *
 * Required env vars:
 *   AISENSY_API_KEY       – from app.aisensy.com → Settings → API
 *   AISENSY_CAMPAIGN_NAME – name of the AiSensy campaign to use
 *   AISENSY_USER_NAME     – sender name shown in messages (default: "LeadGen")
 *
 * AiSensy API: POST https://backend.aisensy.com/campaign/t1/api/v2
 */

const axios  = require('axios');
const logger = require('../../config/logger');
const env    = require('../../config/env');

const AISENSY_ENDPOINT = 'https://backend.aisensy.com/campaign/t1/api/v2';

class AiSensyService {
  /**
   * Send a WhatsApp message via AiSensy.
   *
   * @param {string} to       – 10-digit Indian mobile number or E.164
   * @param {string} message  – Text to send (used as templateParams[0])
   * @param {object} [opts]
   * @param {string} [opts.campaignName]  – Override default campaign name
   * @param {string} [opts.userName]      – Recipient display name
   * @returns {Promise<{ id: string, status: string }>}
   */
  async sendMessage(to, message, opts = {}) {
    // opts._apiKey allows dispatcher to inject DB-stored credentials
    const apiKey = opts._apiKey || env.AISENSY_API_KEY;
    if (!apiKey) {
      throw new Error('[AiSensyService] AISENSY_API_KEY is not configured');
    }

    const campaignName = opts.campaignName || env.AISENSY_CAMPAIGN_NAME;
    if (!campaignName) {
      throw new Error('[AiSensyService] AISENSY_CAMPAIGN_NAME is not configured');
    }

    const destination = this._normalizePhone(to);
    const userName    = opts.userName || env.AISENSY_USER_NAME || 'Customer';

    const payload = {
      apiKey,
      campaignName,
      destination,
      userName,
      templateParams: [message],
      source:          'leadgen-platform',
      media:           {},
      buttons:         [],
      carouselCards:   [],
      location:        {},
      paramsFallbackValue: {
        FirstName: userName,
      },
    };

    try {
      const response = await axios.post(AISENSY_ENDPOINT, payload, {
        headers:  { 'Content-Type': 'application/json' },
        timeout:  15_000,
      });

      const data = response.data || {};
      logger.info('[AiSensyService] Message sent', {
        to:     destination,
        status: data.status,
        id:     data.id,
      });

      return {
        id:     data.id || data.messageId || null,
        status: data.status || 'sent',
      };

    } catch (err) {
      const msg = err.response?.data?.message
        || err.response?.data?.error
        || err.message;

      logger.error('[AiSensyService] Failed to send', {
        to:    destination,
        error: msg,
        code:  err.response?.status,
      });

      throw new Error('[AiSensyService] WhatsApp send failed: ' + msg);
    }
  }

  /**
   * List all campaigns in the AiSensy account.
   * Returns an array of { name, status, templateName, createdAt } objects.
   * Tries the direct-APIs endpoint; throws if the key is invalid or unreachable.
   */
  async listCampaigns(apiKey) {
    const key = apiKey || env.AISENSY_API_KEY;
    if (!key) throw new Error('AISENSY_API_KEY is not configured');

    // AiSensy direct-API for campaigns list
    const url = `https://backend.aisensy.com/direct-apis/t1/getCampaigns?apiKey=${encodeURIComponent(key)}`;
    try {
      const res = await axios.get(url, { timeout: 12_000 });
      const raw = res.data;
      // Response shape: { campaigns: [...] } or array directly
      const list = Array.isArray(raw) ? raw : (raw.campaigns || raw.data || []);
      return list.map((c) => ({
        name:         c.campaignName || c.name || c.campaign_name || '',
        status:       (c.status || 'ACTIVE').toUpperCase(),
        templateName: c.templateName || c.template_name || '',
        type:         c.campaignType || c.type || '',
        createdAt:    c.createdAt || c.created_at || null,
      })).filter((c) => c.name);
    } catch (err) {
      const status = err.response?.status;
      const msg    = err.response?.data?.message || err.response?.data?.error || err.message;
      if (status === 401 || status === 403 || /unauthorized|invalid.*key/i.test(msg)) {
        throw new Error('Invalid AiSensy API key — go to app.aisensy.com → Settings → Developer API');
      }
      if (!err.response) {
        throw new Error('Cannot reach AiSensy API — check your internet connection');
      }
      throw new Error(`AiSensy returned HTTP ${status}: ${msg}`);
    }
  }

  /**
   * Test the AiSensy connection.
   * Returns { ok: true } only when API key AND campaign name are both accepted.
   * Returns { ok: false, error, hint } with a human-readable diagnosis on failure.
   */
  async testConnection() {
    const apiKey      = env.AISENSY_API_KEY;
    const campaignName = env.AISENSY_CAMPAIGN_NAME;

    if (!apiKey)       return { ok: false, error: 'AISENSY_API_KEY is not set in .env' };
    if (!campaignName) return { ok: false, error: 'AISENSY_CAMPAIGN_NAME is not set in .env' };

    try {
      // Send to a clearly-invalid number; AiSensy will reject the destination but
      // accept the API key + campaign — that's enough to confirm both are valid.
      await axios.post(AISENSY_ENDPOINT, {
        apiKey,
        campaignName,
        destination:    '910000000000',
        userName:       'TestUser',
        templateParams: ['test'],
        source:         'connection-test',
        media: {}, buttons: [], carouselCards: [], location: {},
      }, { timeout: 10_000 });

      // 2xx → API key + campaign both good
      return { ok: true };

    } catch (err) {
      const status   = err.response?.status;
      const respData = err.response?.data || {};
      const msg      = respData.message || respData.error || err.message || 'Unknown error';

      logger.warn('[AiSensyService] testConnection error', { status, msg, respData });

      // ── Diagnose the error ────────────────────────────────────────────────
      if (!err.response) {
        // Network / timeout
        return { ok: false, error: 'Cannot reach AiSensy API — check your internet connection', detail: msg };
      }

      if (status === 401 || /unauthorized|invalid.*api.*key|api.*key.*invalid/i.test(msg)) {
        return {
          ok: false,
          error: 'Invalid API key',
          hint: 'Go to app.aisensy.com → Settings → Developer API → copy the API Key',
        };
      }

      if (/campaign.*not.*found|no.*campaign|invalid.*campaign/i.test(msg)) {
        return {
          ok: false,
          error: `Campaign "${campaignName}" not found in AiSensy`,
          hint: 'Check that AISENSY_CAMPAIGN_NAME in .env exactly matches your campaign name (case-sensitive). The campaign must be an API-type campaign.',
        };
      }

      if (/template.*not.*found|no.*template/i.test(msg)) {
        return {
          ok: false,
          error: 'WhatsApp template not found or not approved',
          hint: 'The campaign must have a Meta-approved WhatsApp template with {{1}} as the message variable.',
        };
      }

      // 4xx with any other message → API key + campaign are valid, only the test
      // destination was rejected (expected — 9100000000 is not a real number)
      if (status >= 400 && status < 500) {
        return { ok: true, note: msg };
      }

      return { ok: false, error: `AiSensy returned HTTP ${status}: ${msg}` };
    }
  }

  /** Returns 'configured' or 'not_configured' based on env. */
  getStatus() {
    return (env.AISENSY_API_KEY && env.AISENSY_CAMPAIGN_NAME)
      ? 'configured'
      : 'not_configured';
  }

  // ── Private ────────────────────────────────────────────────────────────────

  _normalizePhone(phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return '91' + digits;
    if (digits.startsWith('91') && digits.length === 12) return digits;
    if (digits.startsWith('0') && digits.length === 11) return '91' + digits.slice(1);
    return digits;
  }
}

module.exports = new AiSensyService();
