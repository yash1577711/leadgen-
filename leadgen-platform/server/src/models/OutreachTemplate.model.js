'use strict';

const mongoose = require('mongoose');

/**
 * OutreachTemplate
 *
 * Two modes:
 *  useAI = false → "Direct template": body contains {variable} placeholders that
 *                  get filled from lead data directly (no AI call).
 *
 *  useAI = true  → "AI-trained template": trainingExamples are sent to Claude as
 *                  few-shot examples so it generates messages in that exact style.
 *                  systemInstruction overrides the default system prompt.
 *
 * Variables available in body/subject:
 *   {businessName}, {ownerName}, {city}, {category}, {phone}, {website}, {source}
 */

const trainingExampleSchema = new mongoose.Schema({
  context:  { type: String, default: '' },   // e.g. "restaurant in Mumbai"
  message:  { type: String, required: true }, // ideal outreach message for this context
}, { _id: false });

const outreachTemplateSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  description: { type: String, default: '' },

  channel: {
    type:    String,
    enum:    ['sms', 'email', 'whatsapp', 'all'],
    default: 'all',
  },

  // Template body — used directly (with variable substitution) when useAI=false,
  // or as style context/instruction when useAI=true.
  body:    { type: String, required: true },
  subject: { type: String, default: '' }, // email subject; can also use {variables}

  // AI mode
  useAI:             { type: Boolean, default: false },
  systemInstruction: { type: String, default: '' }, // overrides default Claude prompt
  trainingExamples:  [trainingExampleSchema],

  isDefault: { type: Boolean, default: false },
  isActive:  { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, {
  timestamps: true,
});

// Ensure only one default per channel
outreachTemplateSchema.index({ channel: 1, isDefault: 1 });

module.exports = mongoose.model('OutreachTemplate', outreachTemplateSchema);
