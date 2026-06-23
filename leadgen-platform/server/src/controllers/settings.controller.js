'use strict';

const User   = require('../models/User.model');
const env    = require('../config/env');
const logger = require('../config/logger');

// ─── Profile ─────────────────────────────────────────────────────────────────

async function getProfile(req, res, next) {
  try {
    const user = await User.findById(req.user.id).select('-password').lean();
    return res.json({ success: true, user });
  } catch (err) { next(err); }
}

async function updateProfile(req, res, next) {
  try {
    const { name, email } = req.body;
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { name, email },
      { new: true, runValidators: true }
    ).select('-password');
    return res.json({ success: true, user });
  } catch (err) { next(err); }
}

async function changePassword(req, res, next) {
  try {
    const { current, newPassword } = req.body;
    const user = await User.findById(req.user.id);
    const ok = await user.comparePassword(current);
    if (!ok) {
      const e = new Error('Current password is incorrect'); e.statusCode = 400; return next(e);
    }
    user.password = newPassword;
    await user.save();
    return res.json({ success: true, message: 'Password changed' });
  } catch (err) { next(err); }
}

// ─── API Key status ───────────────────────────────────────────────────────────

async function getApiKeyStatus(req, res, next) {
  try {
    return res.json({
      success: true,
      keys: {
        anthropic: !!(env.ANTHROPIC_API_KEY),
        twilio:    !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN),
        gmail:     !!(env.EMAIL_USER && (env.GMAIL_APP_PASSWORD || (env.GMAIL_CLIENT_ID && env.GMAIL_REFRESH_TOKEN))),
        wati:      !!(env.WATI_API_ENDPOINT && env.WATI_ACCESS_TOKEN && env.WATI_TEMPLATE_NAME),
      },
    });
  } catch (err) { next(err); }
}

// ─── Rate limits (stored in env / in-memory for now) ─────────────────────────

async function getRateLimits(req, res, next) {
  try {
    return res.json({
      success: true,
      limits: {
        sms:      env.OUTREACH_SMS_PER_HOUR,
        email:    env.OUTREACH_EMAIL_PER_HOUR,
        whatsapp: env.OUTREACH_WHATSAPP_PER_HOUR,
      },
    });
  } catch (err) { next(err); }
}

async function updateRateLimits(req, res, next) {
  try {
    // Rate limits live in env; persisting runtime overrides in the user doc
    const { sms, email, whatsapp } = req.body;
    if (sms      !== undefined) env.OUTREACH_SMS_PER_HOUR      = Number(sms);
    if (email    !== undefined) env.OUTREACH_EMAIL_PER_HOUR    = Number(email);
    if (whatsapp !== undefined) env.OUTREACH_WHATSAPP_PER_HOUR = Number(whatsapp);
    return res.json({ success: true, message: 'Rate limits updated (session only)' });
  } catch (err) { next(err); }
}

// ─── Blocklist (stored on user doc) ──────────────────────────────────────────

async function getBlocklist(req, res, next) {
  try {
    const user = await User.findById(req.user.id).select('blocklist').lean();
    return res.json({ success: true, entries: user?.blocklist || [] });
  } catch (err) { next(err); }
}

async function addToBlocklist(req, res, next) {
  try {
    const { entry } = req.body;
    await User.findByIdAndUpdate(req.user.id, {
      $addToSet: { blocklist: { value: entry, addedAt: new Date() } },
    });
    return res.json({ success: true, message: 'Added to blocklist' });
  } catch (err) { next(err); }
}

async function removeFromBlocklist(req, res, next) {
  try {
    const { id } = req.params;
    await User.findByIdAndUpdate(req.user.id, {
      $pull: { blocklist: { _id: id } },
    });
    return res.json({ success: true, message: 'Removed from blocklist' });
  } catch (err) { next(err); }
}

// ─── Platform settings (JustDial, LinkedIn, etc.) ────────────────────────────

async function getPlatformSettings(req, res, next) {
  try {
    const user = await User.findById(req.user.id).select('platformSettings').lean();
    return res.json({ success: true, platformSettings: user?.platformSettings || {} });
  } catch (err) { next(err); }
}

async function updatePlatformSettings(req, res, next) {
  try {
    const { platform, settings } = req.body;
    const allowed = ['justdial', 'sulekha', 'indiamart', 'tradeindia', 'linkedin'];
    if (!allowed.includes(platform)) {
      const e = new Error('Unknown platform: ' + platform); e.statusCode = 400; return next(e);
    }

    const update = {};
    if (settings.enabled !== undefined) {
      update[`platformSettings.${platform}.enabled`] = Boolean(settings.enabled);
    }
    // LinkedIn-specific: session cookie
    if (platform === 'linkedin' && settings.liAtCookie !== undefined) {
      update['platformSettings.linkedin.liAtCookie'] = String(settings.liAtCookie).trim();
    }

    await User.findByIdAndUpdate(req.user.id, { $set: update });
    logger.info('[settings] Platform settings updated', { userId: req.user.id, platform });
    return res.json({ success: true, message: 'Platform settings saved' });
  } catch (err) { next(err); }
}

module.exports = {
  getProfile,
  updateProfile,
  changePassword,
  getApiKeyStatus,
  getRateLimits,
  updateRateLimits,
  getBlocklist,
  addToBlocklist,
  removeFromBlocklist,
  getPlatformSettings,
  updatePlatformSettings,
};
