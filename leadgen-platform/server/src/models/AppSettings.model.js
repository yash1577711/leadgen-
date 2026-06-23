'use strict';

/**
 * AppSettings.model.js
 *
 * Single-document collection for small app-wide config that doesn't fit a
 * specific user (outreach jobs are processed by BullMQ workers with no user
 * context — leadId/campaignId/channel only) and doesn't warrant its own env
 * var + server restart every time it changes (e.g. switching which Wati
 * template is currently used for WhatsApp sends).
 *
 * Always read/write via the singleton helpers below — there should only
 * ever be one document, keyed by `key: 'global'`.
 */

const mongoose = require('mongoose');

const appSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
    },
    // Name of the Wati template currently used for outbound WhatsApp sends.
    // Falls back to env.WATI_TEMPLATE_NAME when unset (see WatiService).
    watiTemplateName: {
      type: String,
      default: '',
    },
    // Custom WhatsApp message template (persisted across restarts).
    waMessageTemplate: {
      type: String,
      default: '',
    },
    // Active WhatsApp outreach mode — only ONE can be active at a time.
    // 'qr'       → Manual QR (whatsapp-web.js multi-instance)
    // 'wati'     → WATI HTTP API (official, no ban risk)
    // 'aisensy'  → AiSensy HTTP API (official, no ban risk)
    // 'off'      → Disabled
    whatsappMode: {
      type: String,
      enum: ['qr', 'wati', 'aisensy', 'off'],
      default: 'qr',
    },
    // WATI credentials stored in DB (override .env, no restart needed)
    watiApiEndpoint: { type: String, default: '' },
    watiAccessToken: { type: String, default: '' },
    // AiSensy credentials stored in DB (override .env, no restart needed)
    aisensyApiKey:      { type: String, default: '' },
    aisensyCampaignName: { type: String, default: '' },
    aisensyUserName:    { type: String, default: '' },
  },
  { timestamps: true }
);

const AppSettings = mongoose.model('AppSettings', appSettingsSchema);

/** Returns the single global settings doc, creating it if missing. */
async function getGlobalSettings() {
  let doc = await AppSettings.findOne({ key: 'global' });
  if (!doc) {
    doc = await AppSettings.create({ key: 'global' });
  }
  return doc;
}

module.exports = AppSettings;
module.exports.getGlobalSettings = getGlobalSettings;
