'use strict';

const express       = require('express');
const bcrypt        = require('bcryptjs');
const User          = require('../models/User.model');
const authMiddleware  = require('../middleware/auth.middleware');
const adminMiddleware = require('../middleware/admin.middleware');
const logger        = require('../config/logger');

const router = express.Router();

// All admin routes require auth + admin role
router.use(authMiddleware, adminMiddleware);

const DEFAULT_PERMISSIONS = {
  dashboard:  { view: false },
  leads:      { view: false, edit: false },
  scraper:    { view: false, control: false },
  outreach:   { view: false, send: false },
  campaigns:  { view: false, edit: false },
  analytics:  { view: false },
  whatsapp:   { view: false, send: false },
  settings:   { view: false },
};

// ── GET /admin/sub-admins ─────────────────────────────────────────────────────
// List all sub-admins created by this admin
router.get('/sub-admins', async (req, res, next) => {
  try {
    const users = await User.find({ role: 'sub_admin' })
      .select('-password -__v -platformSettings -blocklist')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, data: users });
  } catch (e) {
    return next(e);
  }
});

// ── POST /admin/sub-admins ────────────────────────────────────────────────────
// Create a new sub-admin
router.post('/sub-admins', async (req, res, next) => {
  try {
    const { name, email, password, permissions } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'name, email and password are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    }

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email already registered.' });
    }

    const merged = { ...DEFAULT_PERMISSIONS };
    if (permissions && typeof permissions === 'object') {
      for (const feature of Object.keys(DEFAULT_PERMISSIONS)) {
        if (permissions[feature] && typeof permissions[feature] === 'object') {
          merged[feature] = { ...DEFAULT_PERMISSIONS[feature], ...permissions[feature] };
        }
      }
    }

    const user = await User.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      password,
      role: 'sub_admin',
      permissions: merged,
      createdBy: req.user.id,
    });

    logger.info('[admin.routes] Sub-admin created', { subAdminId: user._id, by: req.user.id });

    return res.status(201).json({
      success: true,
      data: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        permissions: user.permissions,
        isActive: user.isActive,
        createdAt: user.createdAt,
      },
    });
  } catch (e) {
    return next(e);
  }
});

// ── PUT /admin/sub-admins/:id/permissions ─────────────────────────────────────
// Update permissions for a sub-admin
router.put('/sub-admins/:id/permissions', async (req, res, next) => {
  try {
    const { permissions } = req.body;
    if (!permissions || typeof permissions !== 'object') {
      return res.status(400).json({ success: false, message: '`permissions` object is required.' });
    }

    const user = await User.findOne({ _id: req.params.id, role: 'sub_admin' });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Sub-admin not found.' });
    }

    // Merge supplied permissions on top of defaults (guards against unknown keys)
    const merged = { ...DEFAULT_PERMISSIONS };
    for (const feature of Object.keys(DEFAULT_PERMISSIONS)) {
      if (permissions[feature] && typeof permissions[feature] === 'object') {
        merged[feature] = { ...DEFAULT_PERMISSIONS[feature], ...permissions[feature] };
      }
    }
    user.permissions = merged;
    await user.save();

    logger.info('[admin.routes] Sub-admin permissions updated', { subAdminId: user._id, by: req.user.id });

    return res.json({ success: true, data: { permissions: user.permissions } });
  } catch (e) {
    return next(e);
  }
});

// ── PUT /admin/sub-admins/:id/status ─────────────────────────────────────────
// Toggle active/inactive for a sub-admin
router.put('/sub-admins/:id/status', async (req, res, next) => {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ success: false, message: '`isActive` boolean is required.' });
    }

    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'sub_admin' },
      { $set: { isActive } },
      { new: true, select: '-password -__v' }
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'Sub-admin not found.' });
    }

    logger.info('[admin.routes] Sub-admin status changed', { subAdminId: user._id, isActive, by: req.user.id });

    return res.json({ success: true, data: { isActive: user.isActive } });
  } catch (e) {
    return next(e);
  }
});

// ── PUT /admin/sub-admins/:id/password ───────────────────────────────────────
// Reset sub-admin password
router.put('/sub-admins/:id/password', async (req, res, next) => {
  try {
    const { password } = req.body;
    if (!password || password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    }

    const user = await User.findOne({ _id: req.params.id, role: 'sub_admin' });
    if (!user) return res.status(404).json({ success: false, message: 'Sub-admin not found.' });

    user.password = password; // pre-save hook will hash it
    await user.save();

    return res.json({ success: true, message: 'Password reset successfully.' });
  } catch (e) {
    return next(e);
  }
});

// ── DELETE /admin/sub-admins/:id ──────────────────────────────────────────────
// Delete a sub-admin
router.delete('/sub-admins/:id', async (req, res, next) => {
  try {
    const user = await User.findOneAndDelete({ _id: req.params.id, role: 'sub_admin' });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Sub-admin not found.' });
    }
    logger.info('[admin.routes] Sub-admin deleted', { subAdminId: req.params.id, by: req.user.id });
    return res.json({ success: true, message: 'Sub-admin deleted.' });
  } catch (e) {
    return next(e);
  }
});

module.exports = router;
