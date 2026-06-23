'use strict';

/**
 * OutreachOrchestrator
 *
 * Orchestrates multi-channel outreach for individual leads.
 *
 * processLead(lead, campaignId):
 *  1. Scores the lead via LeadScorer - skips if score < LEAD_SCORE_SKIP_THRESHOLD
 *  2. Generates per-channel messages via MessageGenerator
 *  3. Queues a send job in the outreach BullMQ queue for each channel
 *  4. Updates the lead document status to 'processing'
 */

const logger    = require('../../config/logger');
const env       = require('../../config/env');
const Lead      = require('../../models/Lead.model');
const Campaign  = require('../../models/Campaign.model');

// Use the shared outreach queue so the worker can pick up jobs
const { addOutreachJob } = require('../queue/outreachQueue');

// ---------------------------------------------------------------------------
// Lazy-require AI services to avoid circular-require issues
// ---------------------------------------------------------------------------
function getLeadScorer() {
  return require('../ai/LeadScorer');   // eslint-disable-line global-require
}

function getMessageGenerator() {
  return require('../ai/MessageGenerator');  // eslint-disable-line global-require
}

// ---------------------------------------------------------------------------
// Template variable substitution — used for manual message overrides.
// Uses sensible fallbacks so missing fields never produce rough output like
// "Hi ," or "business in ," — every placeholder resolves to readable text.
// ---------------------------------------------------------------------------
function fillTemplateVars(template, lead) {
  // Fallbacks chosen to produce grammatically natural sentences when data is absent
  const vars = {
    businessName: lead.businessName || 'your business',
    ownerName:    lead.ownerName    || 'there',       // "Hi there!" reads fine
    city:         lead.city         || 'your area',   // "in your area" reads fine
    category:     lead.category     || 'business',
    phone:        lead.phone        || '',
    website:      lead.website      || '',
    source:       lead.source       || '',
  };

  let result = template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
  );

  // Clean up any double-spaces or trailing commas that slipped through
  // (e.g. a template had ", {city}," but city was already part of a phrase)
  result = result
    .replace(/[ \t]{2,}/g, ' ')   // collapse multiple spaces
    .replace(/,\s*,/g,    ',')    // collapse double commas
    .trim();

  return result;
}

// ---------------------------------------------------------------------------
// OutreachOrchestrator
// ---------------------------------------------------------------------------
class OutreachOrchestrator {
  /**
   * Full outreach pipeline for a single lead.
   *
   * @param {object} lead        - Lead document (plain object or Mongoose doc)
   * @param {string} campaignId  - Campaign MongoDB ObjectId string
   * @param {string[]} [channelOverride] - If set, use these channels instead of the campaign's.
   * @param {string} [messageOverride] - If set, send this text (with {var} substitution) instead of AI.
   * @param {string} [subjectOverride] - If set, use this email subject (with {var} substitution).
   * @returns {Promise<{queued: string[], skipped: boolean, score: number}>}
   */
  async processLead(lead, campaignId, channelOverride = null, messageOverride = null, subjectOverride = null) {
    if (!lead || !campaignId) {
      throw new Error('[OutreachOrchestrator] processLead requires lead and campaignId');
    }

    const leadId   = String(lead._id);
    const skipThreshold = env.LEAD_SCORE_SKIP_THRESHOLD;

    // ------------------------------------------------------------------
    // 1. Score the lead
    // ------------------------------------------------------------------
    let score = 0;
    try {
      const { scoreLead } = getLeadScorer();
      score = await scoreLead(lead);
    } catch (scorerErr) {
      logger.warn('[OutreachOrchestrator] LeadScorer failed - using score 0', {
        leadId,
        error: scorerErr.message,
      });
      score = 0;
    }

    if (score < skipThreshold) {
      logger.info('[OutreachOrchestrator] Lead score below threshold - skipping', {
        leadId,
        score,
        threshold: skipThreshold,
      });
      return { queued: [], skipped: true, score };
    }

    // ------------------------------------------------------------------
    // 2. Fetch campaign to determine channels
    // ------------------------------------------------------------------
    let campaign;
    try {
      campaign = await Campaign.findById(campaignId).lean();
    } catch (dbErr) {
      throw new Error(
        '[OutreachOrchestrator] Could not load campaign ' + campaignId + ': ' + dbErr.message
      );
    }

    if (!campaign) {
      throw new Error('[OutreachOrchestrator] Campaign not found: ' + campaignId);
    }

    const channels = (channelOverride && channelOverride.length > 0)
      ? channelOverride
      : (campaign.channels && campaign.channels.length > 0 ? campaign.channels : ['sms']);

    if (channels.length === 0) {
      return { queued: [], skipped: true, score };
    }

    // ------------------------------------------------------------------
    // 3. Generate per-channel messages
    // ------------------------------------------------------------------
    const messages = {};
    const { generateOutreachMessage } = getMessageGenerator();

    for (const channel of channels) {
      if (messageOverride) {
        messages[channel] = {
          message: fillTemplateVars(messageOverride, lead),
          subject: subjectOverride ? fillTemplateVars(subjectOverride, lead) : undefined,
        };
        continue;
      }
      try {
        messages[channel] = await generateOutreachMessage(lead, channel);
      } catch (genErr) {
        logger.warn('[OutreachOrchestrator] MessageGenerator failed for channel', {
          leadId,
          channel,
          error: genErr.message,
        });
        // Fall back to campaign template if AI generation fails
        messages[channel] = { message: campaign.messageTemplate || this._defaultMessage(lead, channel) };
      }
    }

    // ------------------------------------------------------------------
    // 4. Queue send jobs via the shared outreach queue (outreach-jobs)
    // ------------------------------------------------------------------
    const queuedChannels = [];

    for (const channel of channels) {
      const message = messages[channel];
      if (!message) continue;

      const destination = this._getDestination(lead, channel);
      if (!destination) {
        logger.warn('[OutreachOrchestrator] No destination for channel - skipping', {
          leadId,
          channel,
        });
        continue;
      }

      const msgText    = (message && message.message) ? message.message : String(message || '');
      const msgSubject = (message && message.subject) ? message.subject : undefined;

      await addOutreachJob(
        { leadId, campaignId, channel, to: destination, message: msgText, subject: msgSubject, score },
        { jobId: 'outreach:' + channel + ':' + leadId }
      );
      queuedChannels.push(channel);

      logger.debug('[OutreachOrchestrator] Queued outreach job', { channel, to: destination });
    }

    // ------------------------------------------------------------------
    // 5. Update lead status to 'processing' — ONLY if a job was actually
    //    queued. If every channel lacked a destination (e.g. no email/phone
    //    on this lead), there is nothing in flight to resolve the status
    //    later, so the lead would be stuck on 'processing' forever. Leave
    //    it as-is in that case so it remains visible/retriable.
    // ------------------------------------------------------------------
    if (queuedChannels.length > 0) {
      try {
        await Lead.findByIdAndUpdate(leadId, {
          $set:  { status: 'processing' },
          $inc:  { outreachAttempts: 1 },
        });
      } catch (updateErr) {
        logger.warn('[OutreachOrchestrator] Failed to update lead status', {
          leadId,
          error: updateErr.message,
        });
      }
    }

    logger.info('[OutreachOrchestrator] Lead queued for outreach', {
      leadId,
      campaignId,
      score,
      channels: queuedChannels,
    });

    return { queued: queuedChannels, skipped: false, score };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Returns the contact address for a given channel.
   * @private
   */
  _getDestination(lead, channel) {
    switch (channel) {
      case 'sms':
        return lead.phone || lead.altPhone || null;
      case 'email':
        return lead.email || null;
      case 'whatsapp':
        return lead.whatsapp || lead.phone || null;
      default:
        return null;
    }
  }

  /**
   * Fallback message when AI generation is unavailable.
   * @private
   */
  _defaultMessage(lead, channel) {
    const name = lead.businessName || lead.ownerName || 'there';
    if (channel === 'email') {
      return (
        '<p>Hi ' + name + ',</p>' +
        '<p>We help businesses like yours grow with smart automation. ' +
        'Would you be open to a quick chat?</p>' +
        '<p>Best regards,<br/>The LeadGen Team</p>'
      );
    }
    return (
      'Hi ' + name + '! We help local businesses grow with automation. ' +
      'Interested in a free demo? Reply YES to learn more.'
    );
  }
}

module.exports = new OutreachOrchestrator();
