'use strict';

const mongoose = require('mongoose');

const leadSchema = new mongoose.Schema(
  {
    businessName: {
      type: String,
      trim: true,
    },
    ownerName: {
      type: String,
      trim: true,
    },
    phone: {
      type: String,
      unique: true,
      index: true,
      trim: true,
    },
    altPhone: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      lowercase: true,
      trim: true,
    },
    whatsapp: {
      type: String,
      trim: true,
    },
    website: {
      type: String,
      trim: true,
    },
    address: {
      type: String,
      trim: true,
    },
    city: {
      type: String,
      index: true,
      trim: true,
    },
    state: {
      type: String,
      trim: true,
    },
    pincode: {
      type: String,
      trim: true,
    },
    category: {
      type: String,
      enum: [
        // Core product categories
        'shoes', 'clothes', 'skincare', 'food', 'jewellery',
        'supplements', 'accessories', 'home_decor', 'sports_fitness', 'electronics',
        // New product categories
        'baby_products', 'pet_products', 'books', 'automotive',
        // Business / service lead categories
        'services', 'ecommerce_brands',
        // Legacy (keep for backwards compat)
        'restaurant', 'retail', 'salon', 'gym', 'clinic', 'hotel', 'school',
        'real_estate', 'automobile', 'grocery', 'pharmacy', 'clothing', 'hardware',
        'travel', 'photography', 'event', 'coaching', 'other',
      ],
      index: true,
    },
    source: {
      type: String,
      enum: ['justdial', 'sulekha', 'google_maps', 'indiamart', 'tradeindia', 'linkedin', 'amazon', 'flipkart', 'meesho', 'shopsy', 'manual', 'other'],
      index: true,
    },
    status: {
      type: String,
      // 'processing' = outreach job queued, not yet confirmed sent (set by
      // OutreachOrchestrator). Must transition to 'contacted' once the
      // outreach worker confirms at least one channel sent successfully.
      // 'good_lead'/'bounced' are the GoodLeadsPage / response-classification
      // taxonomy (constants.js LEAD_STATUSES) — kept alongside the
      // contacted/interested/converted/invalid taxonomy since both are used
      // by different parts of the app; this enum is the union of both.
      enum: ['new', 'processing', 'good_lead', 'not_interested', 'bounced', 'contacted', 'interested', 'converted', 'invalid'],
      default: 'new',
      index: true,
    },
    aiScore: {
      type: Number,
      min: 0,
      max: 100,
    },
    outreachAttempts: {
      type: Number,
      default: 0,
    },
    lastOutreachAt: {
      type: Date,
    },
    lastResponseAt: {
      type: Date,
    },
    lastResponseText: {
      type: String,
    },
    outreachLogs: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'OutreachLog',
      },
    ],
    isVerified: {
      type: Boolean,
      default: false,
    },
    tags: [
      {
        type: String,
        trim: true,
      },
    ],
    scrapedAt: {
      type: Date,
    },
    scrapeDate: {
      type: String,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Track whether this is a new document before saving
leadSchema.pre('save', function (next) {
  this._wasNew = this.isNew;
  next();
});

// After a new lead is saved, trigger WhatsApp outreach asynchronously
leadSchema.post('save', function (doc) {
  if (!doc._wasNew) return;
  const phone = doc.whatsapp || doc.phone;
  if (!phone) return;
  setImmediate(() => {
    try {
      const WAMulti = require('../services/outreach/WhatsAppMultiService');
      WAMulti.handleNewLead(doc).catch(() => {});
    } catch (_) {}
  });
});

const Lead = mongoose.model('Lead', leadSchema);

module.exports = Lead;
