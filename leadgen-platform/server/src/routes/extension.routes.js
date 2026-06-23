'use strict';

const router  = require('express').Router();
const auth    = require('../middleware/auth.middleware');
const logger  = require('../config/logger');

const WhatsAppQueue = require('../models/WhatsAppQueue.model');
const Lead          = require('../models/Lead.model');

const POSITIVE = ['yes','ok','okay','sure','interested','please','send','more info',
  'tell me','price','how much','call me','connect','ha ','haan','ji ','batao','share',
  'details','chahiye','bata','intrested','want'];
const NEGATIVE = ['no','not interested','stop',"don't",'dont','nahi','nhi',
  'mat bhejo','band karo','remove','block','spam','wrong number','galat',
  'nhi chahiye','not now'];

function classifyReply(text) {
  const t = (text || '').toLowerCase();
  if (NEGATIVE.some((k) => t.includes(k))) return 'not_interested';
  if (POSITIVE.some((k) => t.includes(k))) return 'good_lead';
  return 'processing';
}

// GET /api/v1/extension/pending — fetch next batch for the extension to send
router.get('/pending', auth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);
    const items = await WhatsAppQueue
      .find({ status: 'pending', attempts: { $lt: 5 } })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean();
    res.json({ success: true, data: items });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// POST /api/v1/extension/sent — mark a queue item as sent by the extension
router.post('/sent', auth, async (req, res) => {
  try {
    const { queueId } = req.body;
    if (!queueId) return res.status(400).json({ success: false, message: 'queueId required' });

    const item = await WhatsAppQueue.findByIdAndUpdate(
      queueId,
      { $set: { status: 'sent', provider: 'extension', updatedAt: new Date() } },
      { new: true }
    );
    if (!item) return res.status(404).json({ success: false, message: 'Queue item not found' });

    if (item.leadId) {
      await Lead.findByIdAndUpdate(item.leadId, {
        $set: { status: 'processing', lastOutreachAt: new Date() }
      });
    }

    logger.info(`[Extension] Sent → ${item.phone}`);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// POST /api/v1/extension/failed — mark as failed, increment attempts
router.post('/failed', auth, async (req, res) => {
  try {
    const { queueId, error, notOnWhatsapp } = req.body;
    if (!queueId) return res.status(400).json({ success: false, message: 'queueId required' });

    if (notOnWhatsapp) {
      const item = await WhatsAppQueue.findByIdAndUpdate(
        queueId,
        { $set: { status: 'not_on_whatsapp', error: error || 'Not on WhatsApp', updatedAt: new Date() } },
        { new: true }
      );
      if (item?.leadId) {
        await Lead.findByIdAndUpdate(item.leadId, { $set: { status: 'not_interested' } });
      }
    } else {
      await WhatsAppQueue.findByIdAndUpdate(queueId, {
        $set: { status: 'pending', error: error || 'Extension send failed', updatedAt: new Date() },
        $inc: { attempts: 1 }
      });
    }

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// POST /api/v1/extension/reply — incoming WhatsApp reply from extension
router.post('/reply', auth, async (req, res) => {
  try {
    const { phone, message } = req.body;
    if (!phone || !message) return res.status(400).json({ success: false, message: 'phone and message required' });

    const rawPhone = phone.replace(/\D/g, '').replace(/^91/, '');
    const status   = classifyReply(message);

    const lead = await Lead.findOneAndUpdate(
      { phone: { $regex: rawPhone } },
      { $set: { status, lastResponseAt: new Date(), lastResponseText: message } },
      { new: true }
    );

    logger.info(`[Extension] Reply from ${rawPhone}: "${message.substring(0,60)}" → ${status}`);
    res.json({ success: true, leadStatus: status, leadFound: !!lead });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET /api/v1/extension/stats — queue stats for extension popup
router.get('/stats', auth, async (req, res) => {
  try {
    const agg = await WhatsAppQueue.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    const map = {};
    agg.forEach((r) => { map[r._id] = r.count; });
    res.json({
      success: true,
      data: {
        pending: map.pending || 0,
        sent:    map.sent    || 0,
        failed:  map.failed  || 0,
        not_on_whatsapp: map.not_on_whatsapp || 0,
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

module.exports = router;
