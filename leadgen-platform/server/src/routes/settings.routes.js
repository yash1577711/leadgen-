'use strict';

const express = require('express');
const authenticate = require('../middleware/auth.middleware');
const {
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
} = require('../controllers/settings.controller');

const router = express.Router();

router.use(authenticate);

router.get('/profile',         getProfile);
router.put('/profile',         updateProfile);
router.post('/change-password', changePassword);

router.get('/api-keys',        getApiKeyStatus);

router.get('/rate-limits',     getRateLimits);
router.put('/rate-limits',     updateRateLimits);

router.get('/blocklist',       getBlocklist);
router.post('/blocklist',      addToBlocklist);
router.delete('/blocklist/:id', removeFromBlocklist);

router.get('/platforms',       getPlatformSettings);
router.put('/platforms',       updatePlatformSettings);

module.exports = router;
