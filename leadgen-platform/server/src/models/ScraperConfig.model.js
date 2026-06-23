'use strict';

const mongoose = require('mongoose');

const platformConfigSchema = new mongoose.Schema({
  enabled:    { type: Boolean, default: false },
  categories: { type: [String], default: [] },
  pageTarget: { type: String, enum: ['mid', 'last', 'both', 'all'], default: 'all' },
}, { _id: false });

const scraperConfigSchema = new mongoose.Schema({
  mode:                 { type: String, enum: ['integrated', 'manual'], default: 'integrated' },
  integratedCategories: { type: [String], default: [] },
  integratedPageTarget: { type: String, enum: ['mid', 'last', 'both', 'all'], default: 'all' },
  platforms: {
    amazon:   { type: platformConfigSchema, default: () => ({ enabled: true,  categories: [], pageTarget: 'all' }) },
    flipkart: { type: platformConfigSchema, default: () => ({ enabled: true,  categories: [], pageTarget: 'all' }) },
    meesho:   { type: platformConfigSchema, default: () => ({ enabled: true,  categories: [], pageTarget: 'all' }) },
    shopsy:   { type: platformConfigSchema, default: () => ({ enabled: true,  categories: [], pageTarget: 'all' }) },
  },
}, { timestamps: true });

module.exports = mongoose.model('ScraperConfig', scraperConfigSchema);
