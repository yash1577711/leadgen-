'use strict';

/**
 * EcomEmailSender
 *
 * Sends a personalized outreach email to an e-commerce seller lead the moment
 * it's scraped + enriched with an email address. Used by both ScraperOrchestrator
 * (live pipeline) and run-ecom-scrapers.js (manual/test runs) so behaviour is
 * identical everywhere.
 *
 * No {placeholder} templating — the message is built directly from the lead's
 * real fields (businessName, source/platform, category), so there's no risk of
 * an unresolved placeholder ever reaching the recipient.
 */

const EmailService = require('./EmailService');
const OutreachLog  = require('../../models/OutreachLog.model');
const Campaign     = require('../../models/Campaign.model');

let logger;
try { logger = require('../../config/logger'); }
catch (_) { logger = console; }

const PLATFORM_LABELS = {
  amazon:   'Amazon',
  flipkart: 'Flipkart',
  meesho:   'Meesho',
  shopsy:   'Shopsy',
};

function buildMessage(lead) {
  const bname    = lead.businessName || 'there';
  const platform = PLATFORM_LABELS[lead.source] || lead.source || 'your online store';

  const subject = `Grow ${bname}'s sales beyond ${platform}`;

  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
  <p>Hi <strong>${bname}</strong>,</p>
  <p>We came across your store <strong>${bname}</strong> while browsing sellers on <strong>${platform}</strong>, and wanted to reach out directly.</p>
  <p>We help ${platform} sellers like you:</p>
  <ul>
    <li>Generate more qualified leads outside the platform</li>
    <li>Automate customer outreach &amp; follow-ups</li>
    <li>Build a direct-to-customer sales channel of your own</li>
  </ul>
  <p>Would you be open to a quick call to discuss how we can help <strong>${bname}</strong> grow?</p>
  <p>Best regards,<br>LeadGen Platform Team</p>
</div>`;

  return { subject, html };
}

/**
 * Sends a personalized email to one e-commerce lead and logs the attempt.
 * Safe to call multiple times for the same lead (no internal dedup — callers
 * should only invoke this once per newly-saved lead).
 *
 * @param {object} lead        Mongoose doc or plain object — needs _id, businessName, email, source
 * @param {string} [campaignId] Optional campaign ObjectId string; falls back to the active campaign
 * @returns {Promise<{sent:boolean, messageId?:string, error?:string, skipped?:boolean}>}
 */
async function sendEcomLeadEmail(lead, campaignId = null) {
  if (!lead || !lead.email) {
    return { sent: false, skipped: true, reason: 'no-email' };
  }

  const { subject, html } = buildMessage(lead);
  const bname = lead.businessName || 'there';

  let resolvedCampaignId = campaignId;
  if (!resolvedCampaignId) {
    try {
      const campaign = await Campaign.findOne({ status: 'active' }).lean();
      resolvedCampaignId = campaign ? campaign._id : null;
    } catch (_) { /* ignore — log without campaign ref */ }
  }

  try {
    const info = await EmailService.sendEmail(lead.email, subject, html);

    await OutreachLog.create({
      lead:     lead._id,
      campaign: resolvedCampaignId || undefined,
      channel:  'email',
      status:   'sent',
      message:  html,
      sentAt:   new Date(),
    }).catch((e) => logger.warn('[EcomEmailSender] OutreachLog save failed: ' + e.message));

    logger.info(`[EcomEmailSender] Sent to "${bname}" <${lead.email}> | messageId: ${info.messageId}`);
    return { sent: true, messageId: info.messageId };

  } catch (err) {
    logger.error(`[EcomEmailSender] Failed for "${bname}" <${lead.email}>: ${err.message}`);

    await OutreachLog.create({
      lead:         lead._id,
      campaign:     resolvedCampaignId || undefined,
      channel:      'email',
      status:       'failed',
      message:      html,
      errorMessage: err.message,
    }).catch(() => {});

    return { sent: false, error: err.message };
  }
}

module.exports = { sendEcomLeadEmail };
