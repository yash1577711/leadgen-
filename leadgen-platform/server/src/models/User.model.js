'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const SALT_ROUNDS = 12;

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 6,
    },
    role: {
      type: String,
      enum: ['admin', 'sub_admin', 'user'],
      default: 'user',
    },
    // Granular permissions — only meaningful for sub_admin role
    permissions: {
      dashboard:  { view: { type: Boolean, default: false } },
      leads:      { view: { type: Boolean, default: false }, edit: { type: Boolean, default: false } },
      scraper:    { view: { type: Boolean, default: false }, control: { type: Boolean, default: false } },
      outreach:   { view: { type: Boolean, default: false }, send: { type: Boolean, default: false } },
      campaigns:  { view: { type: Boolean, default: false }, edit: { type: Boolean, default: false } },
      analytics:  { view: { type: Boolean, default: false } },
      whatsapp:   { view: { type: Boolean, default: false }, send: { type: Boolean, default: false } },
      settings:   { view: { type: Boolean, default: false } },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLogin: {
      type: Date,
    },
    blocklist: [
      {
        value:   { type: String },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    platformSettings: {
      justdial:  { enabled: { type: Boolean, default: true } },
      sulekha:   { enabled: { type: Boolean, default: true } },
      indiamart: { enabled: { type: Boolean, default: true } },
      tradeindia:{ enabled: { type: Boolean, default: true } },
      linkedin: {
        enabled:    { type: Boolean, default: false },
        liAtCookie: { type: String,  default: '' },
      },
    },
  },
  {
    timestamps: true,
  }
);

// Pre-save hook: hash password if modified
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  try {
    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);
    return next();
  } catch (err) {
    return next(err);
  }
});

// Instance method: compare a candidate password against the stored hash
userSchema.methods.comparePassword = async function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

const User = mongoose.model('User', userSchema);

module.exports = User;
