'use strict';

/**
 * outreach.routes.js
 *
 * POST  /send-single           – immediately send to one lead      (auth)
 * POST  /campaign              – queue outreach for all leads      (auth, validate)
 * GET   /logs                  – paginated outreach log history    (auth)
 * POST  /webhook/twilio        – Twilio status-callback + SMS reply webhook (NO auth)
 * POST  /webhook/email         – Inbound e-mail reply webhook              (NO auth)
 * POST  /webhook/wati          – Inbound WhatsApp reply webhook (Wati)     (NO auth)
 * GET   /whatsapp/status       – Wati WhatsApp config status       (auth)
 * POST  /whatsapp/test         – Test Wati API connection          (auth)
 */

const express              = require('express');
const Joi                  = require('joi');
const authMiddleware       = require('../middleware/auth.middleware');
const validate             = require('../middleware/validate.middleware');
const OutreachOrchestrator = require('../services/outreach/OutreachOrchestrator');
const WatiService          = require('../services/outreach/WatiService');
const OutreachLog          = require('../models/OutreachLog.model');
const OutreachTemplate     = require('../models/OutreachTemplate.model');
const Lead                 = require('../models/Lead.model');
const { outreachQueue }    = require('../services/queue/outreachQueue');
const { generateOutreachMessage } = require('../services/ai/MessageGenerator');
const { classifyResponse } = require('../services/ai/ResponseClassifier');
const logger               = require('../config/logger');

const router = express.Router();

// ResponseClassifier returns 3 semantic buckets that don't 1:1 match the
// Lead.model.js status enum — map them so lead.save() never throws a
// validation error.
const CLASSIFICATION_TO_STATUS = {
  good_lead:      'good_lead',
  not_interested: 'not_interested',
  processing:     'contacted', // replied, but unclear — they've been reached; not a fresh 'new' or resolved 'good_lead'
};

/**
 * Classifies an inbound reply and updates the lead's status + matching
 * OutreachLog. Shared by the twilio/email/wati webhook handlers below.
 * @param {object} lead     - Mongoose Lead document
 * @param {string} text     - raw reply text
 * @param {string} channel  - 'sms' | 'email' | 'whatsapp'
 */
async function classifyAndUpdateLead(lead, text, channel) {
  const classification = await classifyResponse(text);
  lead.status = CLASSIFICATION_TO_STATUS[classification] || 'contacted';
  lead.lastResponseAt = new Date();
  lead.lastResponseText = text.slice(0, 500);
  await lead.save();

  await OutreachLog.findOneAndUpdate(
    { lead: lead._id, channel, status: { $in: ['sent', 'delivered'] } },
    { $set: { status: 'responded', response: text.slice(0, 500), respondedAt: new Date() } },
    { sort: { createdAt: -1 } }
  );

  logger.info('outreach.routes: classified inbound reply', {
    leadId: lead._id, channel, classification, newStatus: lead.status,
  });

  return classification;
}

// ─── Joi schemas ──────────────────────────────────────────────────────────────

const sendSingleSchema = Joi.object({
  leadId:     Joi.string().length(24).required(),
  campaignId: Joi.string().length(24).required(),
  channel:    Joi.string().valid('sms', 'email', 'whatsapp').required(),
  message:    Joi.string().max(2000).optional(),
});

const campaignOutreachSchema = Joi.object({
  campaignId: Joi.string().length(24).required(),
  // Optional custom message override — if provided, every lead gets this text
  // (with {variable} placeholders filled from lead data) instead of AI/template.
  message:  Joi.string().max(5000).optional().allow(''),
  subject:  Joi.string().max(500).optional().allow(''),
  channels: Joi.array().items(Joi.string().valid('sms', 'email', 'whatsapp')).max(3).optional(),
  filters: Joi.object({
    status:    Joi.string().optional(),
    category:  Joi.string().optional(),
    source:    Joi.string().optional(),
    city:      Joi.string().optional(),
    // 'today' = only leads scraped today (matches Lead.scrapeDate, the
    // YYYY-MM-DD string every scraper already sets — avoids the createdAt
    // timezone/end-of-day pitfalls from the CSV export date filter bug).
    scope:     Joi.string().valid('today', 'all').optional(),
    // Most-recent-N cap, applied AFTER the other filters (sorted by newest first).
    limit:     Joi.number().integer().min(1).max(5000).optional(),
  }).optional(),
});

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * POST /send-single
 * Body: { leadId, campaignId, channel, message? }
 * Immediately processes one lead through the outreach pipeline.
 */
router.post(
  '/send-single',
  authMiddleware,
  validate(sendSingleSchema),
  async (req, res, next) => {
    try {
      const { leadId, campaignId, channel, message } = req.body;

      const lead = await Lead.findById(leadId).lean();
      if (!lead) {
        return res.status(404).json({
          success: false,
          message: 'Lead not found.',
        });
      }

      // `channel` previously had no effect — processLead() only reads the
      // campaign's configured channels, so a request asking for 'whatsapp'
      // could silently send via 'sms' instead if that's what the campaign
      // happened to be set to. Pass it as an explicit override so a single
      // channel test/send actually uses the requested channel.
      const result = await OutreachOrchestrator.processLead(
        lead,
        campaignId,
        channel ? [channel] : null,
        message || null
      );

      return res.status(202).json({
        success: true,
        message: result.skipped
          ? 'Lead skipped (score below threshold).'
          : 'Outreach job(s) queued.',
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * POST /campaign
 * Body: { campaignId, filters? }
 * Queues outreach for every lead matching the optional filters.
 */
router.post(
  '/campaign',
  authMiddleware,
  validate(campaignOutreachSchema),
  async (req, res, next) => {
    try {
      const { campaignId, filters = {}, message, subject, channels } = req.body;

      // Build Mongoose query from optional filters
      const query = {};
      if (filters.status)   query.status   = filters.status;
      if (filters.category) query.category = filters.category;
      if (filters.source)   query.source   = filters.source;
      if (filters.city)     query.city     = new RegExp(filters.city, 'i');
      if (filters.scope === 'today') {
        query.scrapeDate = new Date().toISOString().slice(0, 10);
      }

      let leadsQuery = Lead.find(query).sort({ createdAt: -1 });
      if (filters.limit) leadsQuery = leadsQuery.limit(filters.limit);
      const leads = await leadsQuery.lean();

      if (leads.length === 0) {
        return res.status(200).json({
          success: true,
          message: 'No matching leads found.',
          data: { queued: 0 },
        });
      }

      const channelOverride = (channels && channels.length > 0) ? channels : null;
      const messageOverride = (message && message.trim()) ? message.trim() : null;
      const subjectOverride = (subject && subject.trim()) ? subject.trim() : null;

      // Process leads asynchronously — don't await all of them before responding
      let queued = 0;
      let skipped = 0;
      const errors = [];

      const BATCH = 20;
      for (let i = 0; i < leads.length; i += BATCH) {
        const batch = leads.slice(i, i + BATCH);
        const results = await Promise.allSettled(
          batch.map((lead) => OutreachOrchestrator.processLead(
            lead, campaignId, channelOverride, messageOverride, subjectOverride
          ))
        );

        results.forEach((r) => {
          if (r.status === 'fulfilled') {
            if (r.value.skipped) skipped += 1;
            else queued += r.value.queued.length;
          } else {
            errors.push(r.reason && r.reason.message);
          }
        });
      }

      logger.info('outreach.routes: campaign outreach queued', {
        campaignId, queued, skipped, errors: errors.length,
      });

      return res.status(202).json({
        success: true,
        message: queued + ' outreach job(s) queued.',
        data: { total: leads.length, queued, skipped, errors: errors.length },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * GET /logs
 * Query params: page, limit, channel, status, leadId, campaignId
 */
router.get('/logs', authMiddleware, async (req, res, next) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page,  10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip  = (page - 1) * limit;

    const query = {};
    if (req.query.channel)    query.channel  = req.query.channel;
    if (req.query.status)     query.status   = req.query.status;
    if (req.query.leadId)     query.lead     = req.query.leadId;
    if (req.query.campaignId) query.campaign = req.query.campaignId;

    const [logs, total] = await Promise.all([
      OutreachLog.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('lead', 'businessName phone email')
        .populate('campaign', 'name')
        .lean(),
      OutreachLog.countDocuments(query),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        logs,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /webhook/twilio
 * Twilio posts here for TWO different things, distinguished by which fields
 * are present:
 *  1. Delivery-status callback for a message WE sent (MessageSid + MessageStatus
 *     present) — just updates OutreachLog's delivery state.
 *  2. An inbound reply FROM the lead (From + Body present, no MessageStatus —
 *     this is Twilio's actual incoming-message webhook format) — classify
 *     the text and update the lead's status (good_lead / not_interested /
 *     still-unclear), the same way email and WhatsApp replies are handled.
 * No auth — Twilio signs the request but we validate it at the service layer if needed.
 */
router.post('/webhook/twilio', async (req, res, next) => {
  try {
    const { MessageSid, MessageStatus, To, From, Body } = req.body;

    logger.info('outreach.routes: Twilio webhook received', {
      MessageSid, MessageStatus, To, From,
    });

    if (MessageSid && MessageStatus) {
      // Case 1: delivery-status callback for an outbound message.
      const statusMap = {
        sent:        'sent',
        delivered:   'delivered',
        undelivered: 'failed',
        failed:      'failed',
        received:    'responded',
      };

      const outreachStatus = statusMap[MessageStatus] || MessageStatus;

      await OutreachLog.findOneAndUpdate(
        { twilioSid: MessageSid },
        {
          $set: {
            status:      outreachStatus,
            deliveredAt: MessageStatus === 'delivered' ? new Date() : undefined,
            respondedAt: MessageStatus === 'received'  ? new Date() : undefined,
            response:    Body || undefined,
          },
        }
      );
    } else if (From && Body) {
      // Case 2: a genuine inbound reply — classify it and update the lead.
      const normalised = From.replace(/\D/g, '').replace(/^91/, '').slice(-10);
      const lead = await Lead.findOne({
        $or: [
          { phone: { $regex: normalised + '$' } },
          { whatsapp: { $regex: normalised + '$' } },
        ],
      });

      if (lead) {
        await classifyAndUpdateLead(lead, Body, 'sms');
      } else {
        logger.warn('outreach.routes: Twilio inbound reply — lead not found', { From });
      }
    }

    // Twilio expects a 200 TwiML response (empty body is fine)
    res.set('Content-Type', 'text/xml');
    return res.status(200).send('<Response></Response>');
  } catch (err) {
    logger.error('outreach.routes: Twilio webhook error', { error: err.message });
    // Still return 200 so Twilio does not retry
    res.set('Content-Type', 'text/xml');
    return res.status(200).send('<Response></Response>');
  }
});

/**
 * POST /webhook/email
 * Called by an inbound email forwarding service (e.g. SendGrid inbound parse,
 * Mailgun routes, etc.) when a recipient replies. Classifies the reply and
 * updates the lead's status, same as the SMS/WhatsApp webhooks.
 * No auth.
 */
router.post('/webhook/email', async (req, res, next) => {
  try {
    const { from, subject, text, html } = req.body;

    logger.info('outreach.routes: inbound email webhook received', { from, subject });

    if (from) {
      const replyEmail = (typeof from === 'string' ? from : from.email || '').toLowerCase().trim();
      const emailMatch = replyEmail.match(/[^\s<>"]+@[^\s<>"]+\.[^\s<>"]+/);
      const cleanEmail = emailMatch ? emailMatch[0] : replyEmail;

      // Look up the LEAD directly by email — previously this grabbed the
      // single most-recently-sent email log across ALL leads and only
      // checked if THAT ONE happened to match, silently missing every other
      // lead's reply.
      const lead = await Lead.findOne({ email: cleanEmail });
      const replyText = (text || html || '').slice(0, 2000);

      if (lead && replyText) {
        await classifyAndUpdateLead(lead, replyText, 'email');
      } else if (!lead) {
        logger.warn('outreach.routes: inbound email — lead not found', { email: cleanEmail });
      }
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    logger.error('outreach.routes: email webhook error', { error: err.message });
    return res.status(200).json({ success: true }); // always ACK
  }
});

/**
 * POST /webhook/wati
 * Called by Wati when an inbound WhatsApp message arrives. Configure this
 * URL in Wati dashboard → Settings → API & Webhooks → Webhook URL — it must
 * be a PUBLICLY reachable URL (Wati cannot reach localhost; use ngrok for
 * local testing or a real deployment for production).
 *
 * Wati's webhook payload varies slightly by event type; for an inbound text
 * message it generally includes `waId` (sender's WhatsApp number, no '+')
 * and `text` (message body). Several historically-seen field-name variants
 * are read defensively since Wati's exact schema has changed across
 * versions. `owner: true` marks an event for a message WE sent (not a
 * customer reply) — skipped.
 * No auth.
 */
router.post('/webhook/wati', async (req, res, next) => {
  try {
    const body = req.body || {};
    logger.info('outreach.routes: Wati webhook received', { eventType: body.eventType || body.type, waId: body.waId });

    if (body.owner === true) {
      return res.status(200).json({ success: true, skipped: 'outbound event' });
    }

    const waId = body.waId || body.whatsappNumber || body.from || body.phone;
    const text = body.text || body.body || body.message || (body.data && body.data.text) || '';

    if (!waId) {
      return res.status(200).json({ success: true });
    }

    const normalised = String(waId).replace(/\D/g, '').replace(/^91/, '').slice(-10);
    const lead = await Lead.findOne({
      $or: [
        { phone: { $regex: normalised + '$' } },
        { whatsapp: { $regex: normalised + '$' } },
      ],
    });

    if (!lead) {
      logger.warn('outreach.routes: Wati inbound reply — lead not found', { waId });
      return res.status(200).json({ success: true });
    }

    if (text) {
      await classifyAndUpdateLead(lead, text, 'whatsapp');
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    logger.error('outreach.routes: Wati webhook error', { error: err.message });
    return res.status(200).json({ success: true }); // always ACK
  }
});

/**
 * GET /queue-stats
 * Returns real-time BullMQ queue depth + lifetime OutreachLog totals.
 */
router.get('/queue-stats', authMiddleware, async (req, res, next) => {
  try {
    const [waiting, active, bullFailed, delayed, totalSent, totalFailed, totalPending] =
      await Promise.all([
        outreachQueue.getWaitingCount(),
        outreachQueue.getActiveCount(),
        outreachQueue.getFailedCount(),
        outreachQueue.getDelayedCount(),
        OutreachLog.countDocuments({ status: { $in: ['sent', 'delivered'] } }),
        OutreachLog.countDocuments({ status: 'failed' }),
        OutreachLog.countDocuments({ status: 'pending' }),
      ]);
    return res.json({
      success: true,
      data: {
        // BullMQ live queue depth
        waiting, active, failed: bullFailed, delayed,
        pending: waiting + active + delayed,
        // Lifetime OutreachLog counts (the useful metric for users)
        totalSent,
        totalFailed,
        totalPending,
        totalAttempted: totalSent + totalFailed + totalPending,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /whatsapp/status
 * Returns Wati WhatsApp configuration status.
 */
router.get('/whatsapp/status', authMiddleware, async (req, res, next) => {
  try {
    const status = await WatiService.getStatus();
    const activeTemplate = await WatiService.getActiveTemplateName();
    return res.status(200).json({
      success: true,
      data: { status, provider: 'wati', activeTemplate },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /whatsapp/templates
 * Lists all WhatsApp templates in the connected Wati account, for the
 * dashboard's template-select dropdown.
 */
router.get('/whatsapp/templates', authMiddleware, async (req, res, next) => {
  try {
    const templates = await WatiService.listTemplates();
    const activeTemplate = await WatiService.getActiveTemplateName();
    return res.status(200).json({ success: true, data: { templates, activeTemplate } });
  } catch (err) {
    return next(err);
  }
});

/**
 * PUT /whatsapp/active-template
 * Body: { templateName }
 * Sets which Wati template is used for all subsequent WhatsApp sends —
 * takes effect immediately, no server restart needed.
 */
router.put('/whatsapp/active-template', authMiddleware, async (req, res, next) => {
  try {
    const { templateName } = req.body;
    if (!templateName || typeof templateName !== 'string') {
      return res.status(400).json({ success: false, message: 'templateName is required' });
    }
    const saved = await WatiService.setActiveTemplateName(templateName);
    return res.status(200).json({ success: true, data: { activeTemplate: saved } });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /whatsapp/test
 * Tests the Wati API connection.
 */
router.post('/whatsapp/test', authMiddleware, async (req, res, next) => {
  try {
    const result = await WatiService.testConnection();
    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Outreach Templates — CRUD + Preview
// ═══════════════════════════════════════════════════════════════════════════

const templateSchema = Joi.object({
  name:              Joi.string().min(1).max(100).required(),
  description:       Joi.string().max(500).optional().allow(''),
  channel:           Joi.string().valid('sms', 'email', 'whatsapp', 'all').default('all'),
  body:              Joi.string().min(1).max(5000).required(),
  subject:           Joi.string().max(200).optional().allow(''),
  useAI:             Joi.boolean().default(false),
  systemInstruction: Joi.string().max(2000).optional().allow(''),
  trainingExamples:  Joi.array().items(Joi.object({
    context: Joi.string().max(200).optional().allow(''),
    message: Joi.string().min(1).max(2000).required(),
  })).max(10).optional(),
  isDefault: Joi.boolean().default(false),
  isActive:  Joi.boolean().default(true),
});

/**
 * GET /templates
 * List all templates for the current user.
 */
router.get('/templates', authMiddleware, async (req, res, next) => {
  try {
    const templates = await OutreachTemplate.find({ isActive: true })
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();
    return res.json({ success: true, data: templates });
  } catch (err) { return next(err); }
});

/**
 * POST /templates
 * Create a new template.
 */
router.post('/templates', authMiddleware, validate(templateSchema), async (req, res, next) => {
  try {
    const { isDefault, channel } = req.body;
    // Only one default per channel
    if (isDefault) {
      await OutreachTemplate.updateMany({ channel: { $in: [channel, 'all'] }, isDefault: true }, { $set: { isDefault: false } });
    }
    const tmpl = await OutreachTemplate.create({ ...req.body, createdBy: req.user.id });
    return res.status(201).json({ success: true, data: tmpl });
  } catch (err) { return next(err); }
});

/**
 * PUT /templates/:id
 * Update a template.
 */
router.put('/templates/:id', authMiddleware, async (req, res, next) => {
  try {
    const { isDefault, channel } = req.body;
    if (isDefault) {
      await OutreachTemplate.updateMany({ channel: { $in: [channel, 'all'] }, isDefault: true, _id: { $ne: req.params.id } }, { $set: { isDefault: false } });
    }
    const tmpl = await OutreachTemplate.findByIdAndUpdate(
      req.params.id, req.body, { new: true, runValidators: true }
    );
    if (!tmpl) return res.status(404).json({ success: false, message: 'Template not found' });
    return res.json({ success: true, data: tmpl });
  } catch (err) { return next(err); }
});

/**
 * DELETE /templates/:id
 */
router.delete('/templates/:id', authMiddleware, async (req, res, next) => {
  try {
    await OutreachTemplate.findByIdAndDelete(req.params.id);
    return res.json({ success: true, message: 'Template deleted' });
  } catch (err) { return next(err); }
});

/**
 * POST /templates/preview
 * Preview what a template generates for a sample lead.
 * Body: { templateId, channel, lead: { businessName, city, category, ... } }
 */
router.post('/templates/preview', authMiddleware, async (req, res, next) => {
  try {
    const { templateId, channel = 'whatsapp', lead = {} } = req.body;
    const sampleLead = {
      businessName: lead.businessName || 'Sample Business',
      ownerName:    lead.ownerName    || 'Owner',
      city:         lead.city         || 'Mumbai',
      category:     lead.category     || 'Restaurant',
      phone:        lead.phone        || '9876543210',
      website:      lead.website      || 'samplebusiness.com',
      source:       lead.source       || 'google_maps',
    };
    const result = await generateOutreachMessage(sampleLead, channel, templateId || null);
    return res.json({ success: true, data: result });
  } catch (err) { return next(err); }
});

module.exports = router;
