'use strict';

const mongoose = require('mongoose');

const whatsAppInstanceSchema = new mongoose.Schema(
  {
    instanceId: { type: String, required: true, unique: true, trim: true },
    name:       { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['disconnected', 'initializing', 'qr_ready', 'authenticated', 'ready', 'failed'],
      default: 'disconnected',
    },
    phone:      { type: String, default: null },
    leadsCount: { type: Number, default: 0 },   // total messages sent via this instance
    isActive:   { type: Boolean, default: true },
    createdBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('WhatsAppInstance', whatsAppInstanceSchema);
