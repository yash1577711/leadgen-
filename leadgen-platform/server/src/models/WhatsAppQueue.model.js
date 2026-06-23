'use strict';

const mongoose = require('mongoose');

const whatsAppQueueSchema = new mongoose.Schema(
  {
    leadId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    phone:      { type: String, required: true },
    message:    { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'sending', 'sent', 'failed', 'not_on_whatsapp'],
      default: 'pending',
    },
    instanceId: { type: String, default: null },
    attempts:   { type: Number, default: 0 },
    error:      { type: String, default: null },
  },
  { timestamps: true }
);

whatsAppQueueSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('WhatsAppQueue', whatsAppQueueSchema);
