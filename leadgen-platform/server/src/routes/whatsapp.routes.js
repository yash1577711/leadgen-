'use strict';

const express           = require('express');
const authMiddleware    = require('../middleware/auth.middleware');
const adminMiddleware   = require('../middleware/admin.middleware');
const WAMulti           = require('../services/outreach/WhatsAppMultiService');
const WADispatcher      = require('../services/outreach/WhatsAppDispatcher');
const WhatsAppInstance  = require('../models/WhatsAppInstance.model');
const WhatsAppQueue     = require('../models/WhatsAppQueue.model');
const Lead              = require('../models/Lead.model');
const logger            = require('../config/logger');

const router = express.Router();

// All WhatsApp routes require auth
router.use(authMiddleware);

// ── GET /whatsapp/instances ───────────────────────────────────────────────────
// List all instances with live status overlaid from memory
router.get('/instances', async (req, res, next) => {
  try {
    const dbInstances = await WhatsAppInstance.find().sort({ createdAt: 1 }).lean();
    const liveStates  = WAMulti.getAllStates();
    const data = dbInstances.map((inst) => {
      const live = liveStates[inst.instanceId] || {};
      return {
        ...inst,
        status: live.status || inst.status,
        qr:     live.qr     || null,
        phone:  live.phone  || inst.phone,
      };
    });
    return res.json({ success: true, data });
  } catch (e) { return next(e); }
});

// ── POST /whatsapp/instances ──────────────────────────────────────────────────
router.post('/instances', async (req, res, next) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ success: false, message: '`name` is required.' });
    }
    // Generate a stable instanceId from name + timestamp
    const instanceId = 'wa_' + Date.now();
    const inst = await WhatsAppInstance.create({
      instanceId,
      name: name.trim(),
      createdBy: req.user.id,
    });
    return res.status(201).json({ success: true, data: inst });
  } catch (e) { return next(e); }
});

// ── DELETE /whatsapp/instances/:instanceId ────────────────────────────────────
router.delete('/instances/:instanceId', async (req, res, next) => {
  try {
    const { instanceId } = req.params;
    await WAMulti.disconnectInstance(instanceId).catch(() => {});
    await WhatsAppInstance.findOneAndDelete({ instanceId });
    return res.json({ success: true, message: 'Instance removed.' });
  } catch (e) { return next(e); }
});

// ── POST /whatsapp/instances/:instanceId/connect ──────────────────────────────
router.post('/instances/:instanceId/connect', async (req, res, next) => {
  try {
    const { instanceId } = req.params;
    const inst = await WhatsAppInstance.findOne({ instanceId });
    if (!inst) return res.status(404).json({ success: false, message: 'Instance not found.' });

    // Non-blocking — QR pushed via Socket.io
    WAMulti.initInstance(instanceId).catch((e) =>
      logger.error(`[whatsapp.routes] initInstance error ${instanceId}`, { error: e.message })
    );
    return res.json({ success: true, message: 'Connecting… scan the QR code when it appears.' });
  } catch (e) { return next(e); }
});

// ── POST /whatsapp/instances/:instanceId/disconnect ───────────────────────────
router.post('/instances/:instanceId/disconnect', async (req, res, next) => {
  try {
    await WAMulti.disconnectInstance(req.params.instanceId);
    return res.json({ success: true, message: 'Disconnected.' });
  } catch (e) { return next(e); }
});

// ── GET /whatsapp/queue ───────────────────────────────────────────────────────
// Pending queue stats
router.get('/queue', async (req, res, next) => {
  try {
    const [pending, sent, failed] = await Promise.all([
      WhatsAppQueue.countDocuments({ status: 'pending' }),
      WhatsAppQueue.countDocuments({ status: 'sent' }),
      WhatsAppQueue.countDocuments({ status: 'failed' }),
    ]);
    const recent = await WhatsAppQueue.find({ status: 'pending' })
      .sort({ createdAt: -1 }).limit(20).lean();
    return res.json({ success: true, data: { pending, sent, failed, recent } });
  } catch (e) { return next(e); }
});

// ── GET /whatsapp/template ────────────────────────────────────────────────────
router.get('/template', async (req, res) => {
  return res.json({ success: true, data: { template: WAMulti.getTemplate() } });
});

// ── PUT /whatsapp/template ────────────────────────────────────────────────────
router.put('/template', async (req, res) => {
  const { template } = req.body;
  await WAMulti.setTemplate(template);
  return res.json({ success: true, message: 'Template updated.' });
});

// ── POST /whatsapp/send ───────────────────────────────────────────────────────
// Send to a phone number via the least-loaded available instance
router.post('/send', async (req, res, next) => {
  try {
    const { phone, message, leadId, instanceId } = req.body;
    if (!phone || !message) {
      return res.status(400).json({ success: false, message: '`phone` and `message` are required.' });
    }

    let result;
    if (instanceId) {
      await WAMulti.sendDirect(instanceId, phone, message);
      result = { sent: true, instanceId };
    } else {
      result = await WAMulti.sendToNextAvailable(leadId || null, phone, message);
    }

    if (leadId && result.sent) {
      await Lead.findByIdAndUpdate(leadId, {
        $set: { status: 'processing', lastOutreachAt: new Date() },
        $inc: { outreachAttempts: 1 },
      }).catch(() => {});
    }

    return res.json({ success: true, data: result });
  } catch (e) {
    if (e.message?.includes('not ready')) {
      return res.status(409).json({ success: false, message: e.message });
    }
    return next(e);
  }
});

// ── POST /whatsapp/send-bulk ──────────────────────────────────────────────────
// Send to multiple leads
router.post('/send-bulk', async (req, res, next) => {
  try {
    const { leadIds, message } = req.body;
    if (!Array.isArray(leadIds) || !leadIds.length || !message) {
      return res.status(400).json({ success: false, message: '`leadIds` and `message` are required.' });
    }

    const leads = await Lead.find({
      _id: { $in: leadIds },
      $or: [{ phone: { $ne: null } }, { whatsapp: { $ne: null } }],
    }).lean();

    const results = { sent: 0, queued: 0, failed: 0 };
    for (const lead of leads) {
      const phone = lead.whatsapp || lead.phone;
      if (!phone) { results.failed++; continue; }
      try {
        const r = await WAMulti.sendToNextAvailable(lead._id, phone, message);
        if (r.sent) {
          results.sent++;
          await Lead.findByIdAndUpdate(lead._id, {
            $set: { status: 'processing', lastOutreachAt: new Date() },
            $inc: { outreachAttempts: 1 },
          });
        } else {
          results.queued++;
        }
      } catch (_) { results.failed++; }
    }

    return res.json({ success: true, data: results });
  } catch (e) { return next(e); }
});

// ── Backward compat: GET /whatsapp/status ────────────────────────────────────
router.get('/status', async (req, res) => {
  const instances = await WhatsAppInstance.find().lean().catch(() => []);
  const states    = WAMulti.getAllStates();
  return res.json({
    success: true,
    data: {
      instances: instances.map((i) => ({
        ...i,
        ...(states[i.instanceId] || {}),
      })),
    },
  });
});

// ── GET /whatsapp/mode — full status for all 3 modes ─────────────────────────
router.get('/mode', async (req, res, next) => {
  try {
    const status = await WADispatcher.getAllStatus();
    return res.json({ success: true, data: status });
  } catch (e) { return next(e); }
});

// ── PUT /whatsapp/mode — switch active mode (mutex) ───────────────────────────
router.put('/mode', async (req, res, next) => {
  try {
    const { mode } = req.body;
    await WADispatcher.setMode(mode);
    return res.json({ success: true, message: `Mode switched to "${mode}".` });
  } catch (e) {
    if (e.message.startsWith('Invalid mode')) return res.status(400).json({ success: false, message: e.message });
    return next(e);
  }
});

// ── GET /whatsapp/wati/templates — list all templates from WATI account ───────
router.get('/wati/templates', async (req, res, next) => {
  try {
    const WatiService = require('../services/outreach/WatiService');
    const s   = await WADispatcher.getSettings();
    const env = require('../config/env');
    // Inject DB-stored credentials temporarily so listTemplates picks them up
    const origEndpoint = env.WATI_API_ENDPOINT;
    const origToken    = env.WATI_ACCESS_TOKEN;
    if (s.watiApiEndpoint) env.WATI_API_ENDPOINT = s.watiApiEndpoint;
    if (s.watiAccessToken) env.WATI_ACCESS_TOKEN  = s.watiAccessToken;
    let templates;
    try {
      templates = await WatiService.listTemplates();
    } finally {
      env.WATI_API_ENDPOINT = origEndpoint;
      env.WATI_ACCESS_TOKEN = origToken;
    }
    return res.json({ success: true, data: templates });
  } catch (e) {
    return res.status(400).json({ success: false, message: e.message });
  }
});

// ── PUT /whatsapp/wati/config — save WATI credentials ────────────────────────
router.put('/wati/config', async (req, res, next) => {
  try {
    const { apiEndpoint, accessToken, templateName } = req.body;
    await WADispatcher.saveWatiConfig({ apiEndpoint, accessToken, templateName });
    return res.json({ success: true, message: 'WATI configuration saved.' });
  } catch (e) { return next(e); }
});

// ── POST /whatsapp/wati/test — test WATI connection ──────────────────────────
router.post('/wati/test', async (req, res, next) => {
  try {
    const WatiService = require('../services/outreach/WatiService');
    const s = await WADispatcher.getSettings();
    const env = require('../config/env');
    // Temporarily inject DB credentials for the test
    const origEndpoint = env.WATI_API_ENDPOINT;
    const origToken    = env.WATI_ACCESS_TOKEN;
    const origTemplate = env.WATI_TEMPLATE_NAME;
    if (s.watiApiEndpoint)  env.WATI_API_ENDPOINT  = s.watiApiEndpoint;
    if (s.watiAccessToken)  env.WATI_ACCESS_TOKEN  = s.watiAccessToken;
    if (s.watiTemplateName) env.WATI_TEMPLATE_NAME = s.watiTemplateName;
    const result = await WatiService.testConnection();
    env.WATI_API_ENDPOINT  = origEndpoint;
    env.WATI_ACCESS_TOKEN  = origToken;
    env.WATI_TEMPLATE_NAME = origTemplate;
    return res.json({ success: true, data: result });
  } catch (e) { return next(e); }
});

// ── GET /whatsapp/aisensy/campaigns — list campaigns from AiSensy account ─────
router.get('/aisensy/campaigns', async (req, res) => {
  try {
    const AiSensyService = require('../services/outreach/AiSensyService');
    const s   = await WADispatcher.getSettings();
    const env = require('../config/env');
    // Use DB-stored key if present, else fall back to env
    const apiKey = s.aisensyApiKey || env.AISENSY_API_KEY;
    if (!apiKey) {
      return res.status(400).json({ success: false, message: 'AiSensy API key not configured — save it first then retry.' });
    }
    const campaigns = await AiSensyService.listCampaigns(apiKey);
    return res.json({ success: true, data: campaigns });
  } catch (e) {
    return res.status(400).json({ success: false, message: e.message });
  }
});

// ── PUT /whatsapp/aisensy/config — save AiSensy credentials ──────────────────
router.put('/aisensy/config', async (req, res, next) => {
  try {
    const { apiKey, campaignName, userName } = req.body;
    await WADispatcher.saveAiSensyConfig({ apiKey, campaignName, userName });
    return res.json({ success: true, message: 'AiSensy configuration saved.' });
  } catch (e) { return next(e); }
});

// ── POST /whatsapp/aisensy/test — test AiSensy connection ────────────────────
router.post('/aisensy/test', async (req, res, next) => {
  try {
    const AiSensyService = require('../services/outreach/AiSensyService');
    const s = await WADispatcher.getSettings();
    const env = require('../config/env');
    const origKey      = env.AISENSY_API_KEY;
    const origCampaign = env.AISENSY_CAMPAIGN_NAME;
    if (s.aisensyApiKey)       env.AISENSY_API_KEY       = s.aisensyApiKey;
    if (s.aisensyCampaignName) env.AISENSY_CAMPAIGN_NAME = s.aisensyCampaignName;
    const result = await AiSensyService.testConnection();
    env.AISENSY_API_KEY       = origKey;
    env.AISENSY_CAMPAIGN_NAME = origCampaign;
    return res.json({ success: true, data: result });
  } catch (e) { return next(e); }
});

module.exports = router;
