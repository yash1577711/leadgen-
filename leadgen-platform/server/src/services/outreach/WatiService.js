'use strict';

/**
 * WatiService
 *
 * Sends WhatsApp messages via the Wati.io API (replaces AiSensyService).
 * Pure HTTP — no browser / QR code required.
 *
 * Required env vars:
 *   WATI_API_ENDPOINT  – your Wati base URL, e.g. https://live-mt-server.wati.io/123456
 *                        (found in Wati dashboard → API Docs — the number is your tenant ID)
 *   WATI_ACCESS_TOKEN  – Bearer token from Wati dashboard → API Docs → "Your Access Token"
 *                        (paste WITHOUT the "Bearer " prefix — this service adds it)
 *   WATI_TEMPLATE_NAME – name of an approved WhatsApp template (Wati dashboard → Broadcast →
 *                        Templates). Must have exactly one {{1}} variable — the outreach
 *                        message text is sent as that single parameter.
 *   WATI_USER_NAME     – optional, fallback display name (default: "Customer")
 *
 * Wati API: POST {WATI_API_ENDPOINT}/api/v1/sendTemplateMessage?whatsappNumber={number}
 *           GET  {WATI_API_ENDPOINT}/api/v1/getMessageTemplates   (used for testConnection)
 */

const axios  = require('axios');
const logger = require('../../config/logger');
const env    = require('../../config/env');

// Lazy require to dodge any circular-require issues at module load time.
function getAppSettings() {
  return require('../../models/AppSettings.model'); // eslint-disable-line global-require
}

class WatiService {
  constructor() {
    // Cache template-name → variable-name lookups (e.g. 'default_welcome' → 'name')
    // so we don't call getMessageTemplates on every single send.
    this._paramNameCache = new Map();
  }

  /**
   * Returns the template name to actually use for sends: the dashboard-
   * selected one (AppSettings.watiTemplateName, settable via
   * PUT /outreach/whatsapp/active-template with NO server restart needed)
   * if set, otherwise falls back to WATI_TEMPLATE_NAME from .env.
   * Deliberately NOT cached in-process — a dashboard change must take
   * effect on the very next send, not after a restart.
   */
  async getActiveTemplateName() {
    try {
      const AppSettings = getAppSettings();
      const settings = await AppSettings.getGlobalSettings();
      if (settings.watiTemplateName) return settings.watiTemplateName;
    } catch (e) {
      logger.warn('[WatiService] Could not read AppSettings, falling back to env: ' + e.message);
    }
    return env.WATI_TEMPLATE_NAME || null;
  }

  /**
   * Persists the dashboard-selected template name so it survives restarts
   * and applies to every send from this point on.
   */
  async setActiveTemplateName(templateName) {
    const AppSettings = getAppSettings();
    const settings = await AppSettings.getGlobalSettings();
    settings.watiTemplateName = templateName || '';
    await settings.save();
    logger.info('[WatiService] Active template set', { templateName });
    return settings.watiTemplateName;
  }

  /**
   * Fetches all templates from the Wati account — used to populate the
   * dashboard's template-select dropdown. Returns a simplified shape
   * (name/status/category/language/body/paramCount) rather than Wati's
   * full raw object.
   */
  async listTemplates() {
    const endpoint = this._endpoint();
    const token = env.WATI_ACCESS_TOKEN;
    if (!endpoint) throw new Error('[WatiService] WATI_API_ENDPOINT is not configured');
    if (!token) throw new Error('[WatiService] WATI_ACCESS_TOKEN is not configured');

    const response = await axios.get(`${endpoint}/api/v1/getMessageTemplates`, {
      headers: { Authorization: this._authHeader(token) },
      timeout: 10_000,
    });
    const templates = response.data?.messageTemplates || response.data?.templates || [];

    return templates.map((t) => ({
      name:       t.elementName || t.name,
      status:     (t.status || t.templateStatus || '').toUpperCase(),
      category:   t.category || null,
      language:   t.language?.value || null,
      body:       t.body || '',
      paramCount: (t.customParams || t.bodyParams || []).length,
    }));
  }

  /**
   * Looks up the actual parameter name Wati expects for this template's
   * single variable. Templates created via the dashboard often get a
   * descriptive name (e.g. "name") instead of the literal positional "1" —
   * sending with the wrong key returns a cryptic 400 ("cannot have typos or
   * blank text") with no indication the param NAME was the problem.
   * Falls back to '1' if the template has no declared custom params.
   */
  async _resolveParamName(templateName) {
    if (this._paramNameCache.has(templateName)) {
      return this._paramNameCache.get(templateName);
    }

    const fallback = '1';
    try {
      const endpoint = this._endpoint();
      const token = env.WATI_ACCESS_TOKEN;
      const response = await axios.get(`${endpoint}/api/v1/getMessageTemplates`, {
        headers: { Authorization: this._authHeader(token) },
        timeout: 10_000,
      });
      const templates = response.data?.messageTemplates || response.data?.templates || [];
      const found = templates.find(
        (t) => (t.elementName || t.name || '').toLowerCase() === templateName.toLowerCase()
      );
      const params = found?.customParams || found?.bodyParams || [];
      const paramName = params[0]?.paramName || fallback;
      this._paramNameCache.set(templateName, paramName);
      return paramName;
    } catch (e) {
      logger.warn('[WatiService] Could not resolve template param name, defaulting to "1": ' + e.message);
      return fallback;
    }
  }

  /**
   * Send a WhatsApp message via Wati (template-based — required for
   * business-initiated outreach under WhatsApp policy).
   *
   * @param {string} to       – 10-digit Indian mobile number or E.164
   * @param {string} message  – Text to send (used as the template's {{1}} parameter)
   * @param {object} [opts]
   * @param {string} [opts.templateName]   – Override default template name
   * @param {string} [opts.broadcastName]  – Override default broadcast name
   * @param {string} [opts.userName]       – Recipient display name
   * @param {string} [opts.paramName]      – Override the auto-detected template variable name
   * @returns {Promise<{ id: string, status: string }>}
   */
  async sendMessage(to, message, opts = {}) {
    // opts._apiEndpoint / opts._accessToken allow dispatcher to inject DB credentials
    const endpoint = opts._apiEndpoint ? opts._apiEndpoint.replace(/\/+$/, '') : this._endpoint();
    const token    = opts._accessToken || env.WATI_ACCESS_TOKEN;
    if (!endpoint) throw new Error('[WatiService] WATI_API_ENDPOINT is not configured');
    if (!token)    throw new Error('[WatiService] WATI_ACCESS_TOKEN is not configured');

    const templateName = opts.templateName || await this.getActiveTemplateName();
    if (!templateName) {
      throw new Error('[WatiService] No active Wati template configured (set one in the dashboard or WATI_TEMPLATE_NAME in .env)');
    }

    const destination   = this._normalizePhone(to);
    const broadcastName = opts.broadcastName || `leadgen_${Date.now()}`;
    const paramName     = opts.paramName || await this._resolveParamName(templateName);

    const payload = {
      template_name:  templateName,
      broadcast_name: broadcastName,
      parameters: [
        { name: paramName, value: message },
      ],
    };

    try {
      const response = await axios.post(
        `${endpoint}/api/v1/sendTemplateMessage`,
        payload,
        {
          params:  { whatsappNumber: destination },
          headers: {
            'Content-Type': 'application/json',
            Authorization:  this._authHeader(token),
          },
          timeout: 15_000,
        }
      );

      const data = response.data || {};
      // Wati returns { result: true/false, ... } — result:false with HTTP 200
      // is how it signals a rejected send (e.g. invalid number, template mismatch).
      if (data.result === false) {
        throw new Error(data.info || data.message || 'Wati rejected the send');
      }

      logger.info('[WatiService] Message sent', {
        to:     destination,
        status: data.status || 'sent',
      });

      return {
        id:     data.messageId || data.id || null,
        status: data.status || 'sent',
      };

    } catch (err) {
      const msg = err.response?.data?.info
        || err.response?.data?.message
        || err.response?.data?.error
        || err.message;

      logger.error('[WatiService] Failed to send', {
        to:    destination,
        error: msg,
        code:  err.response?.status,
      });

      throw new Error('[WatiService] WhatsApp send failed: ' + msg);
    }
  }

  /**
   * Test the Wati connection. Calls getMessageTemplates — a harmless GET that
   * fails immediately on bad endpoint/token, and lets us confirm the
   * configured template actually exists and is approved.
   * Returns { ok: true } on success, { ok: false, error, hint } on failure.
   */
  async testConnection() {
    const endpoint = this._endpoint();
    const token    = env.WATI_ACCESS_TOKEN;
    const templateName = await this.getActiveTemplateName();

    if (!endpoint) return { ok: false, error: 'WATI_API_ENDPOINT is not set in .env' };
    if (!token)    return { ok: false, error: 'WATI_ACCESS_TOKEN is not set in .env' };
    if (!templateName) return { ok: false, error: 'No active template — select one in the dashboard or set WATI_TEMPLATE_NAME in .env' };

    try {
      const response = await axios.get(`${endpoint}/api/v1/getMessageTemplates`, {
        headers: { Authorization: this._authHeader(token) },
        timeout: 10_000,
      });

      const templates = response.data?.messageTemplates || response.data?.templates || [];
      const found = templates.find(
        (t) => (t.elementName || t.name || '').toLowerCase() === templateName.toLowerCase()
      );

      if (!found) {
        return {
          ok: false,
          error: `Template "${templateName}" not found in your Wati account`,
          hint: 'Check WATI_TEMPLATE_NAME matches a template name exactly (Wati dashboard → Broadcast → Templates). It must be Meta-approved.',
        };
      }

      const status = (found.status || found.templateStatus || '').toUpperCase();
      if (status && status !== 'APPROVED' && status !== 'ACTIVE') {
        return {
          ok: false,
          error: `Template "${templateName}" exists but is not approved (status: ${status})`,
          hint: 'Wait for Meta to approve the template, or use a different already-approved one.',
        };
      }

      return { ok: true };

    } catch (err) {
      const status   = err.response?.status;
      const respData = err.response?.data || {};
      const msg       = respData.message || respData.info || respData.error || err.message || 'Unknown error';

      logger.warn('[WatiService] testConnection error', { status, msg, respData });

      if (!err.response) {
        return { ok: false, error: 'Cannot reach Wati API — check WATI_API_ENDPOINT and your internet connection', detail: msg };
      }

      if (status === 401 || status === 403 || /unauthorized|invalid.*token/i.test(msg)) {
        return {
          ok: false,
          error: 'Invalid access token',
          hint: 'Go to Wati dashboard → API Docs → copy "Your Access Token" exactly (no "Bearer " prefix needed, this service adds it)',
        };
      }

      if (status === 404) {
        return {
          ok: false,
          error: 'Wati endpoint not found (404)',
          hint: 'Check WATI_API_ENDPOINT — it should look like https://live-mt-server.wati.io/<your-tenant-id> with no trailing slash and no /api/v1 suffix.',
        };
      }

      return { ok: false, error: `Wati returned HTTP ${status || '?'}: ${msg}` };
    }
  }

  /** Returns 'configured' or 'not_configured' — checks the dashboard-selected
   *  template too, not just the .env fallback, so this is async now. */
  async getStatus() {
    const templateName = await this.getActiveTemplateName();
    return (env.WATI_API_ENDPOINT && env.WATI_ACCESS_TOKEN && templateName)
      ? 'configured'
      : 'not_configured';
  }

  // ── Private ────────────────────────────────────────────────────────────────

  _endpoint() {
    const ep = (env.WATI_API_ENDPOINT || '').trim();
    return ep.endsWith('/') ? ep.slice(0, -1) : ep;
  }

  _authHeader(token) {
    const t = token.trim();
    return t.toLowerCase().startsWith('bearer ') ? t : `Bearer ${t}`;
  }

  _normalizePhone(phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return '91' + digits;
    if (digits.startsWith('91') && digits.length === 12) return digits;
    if (digits.startsWith('0') && digits.length === 11) return '91' + digits.slice(1);
    return digits;
  }
}

module.exports = new WatiService();
