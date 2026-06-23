'use strict';

/**
 * scraper.routes.js
 *
 * POST  /start        – enqueue a new scrape job        (auth, scraperLimiter)
 * POST  /stop         – cancel the running job          (auth)
 * GET   /status       – latest ScraperJob status        (auth)
 * GET   /jobs         – paginated job history           (auth)
 * GET   /dedup-stats  – dedup bloom-filter / DB stats   (auth)
 */

const express            = require('express');
const authMiddleware     = require('../middleware/auth.middleware');
const { scraperLimiter } = require('../middleware/rateLimiter.middleware');
const { addScraperJob, scraperQueue } = require('../services/queue/scraperQueue');
const ScraperJob         = require('../models/ScraperJob.model');
const DedupService       = require('../services/dedup/DedupService');
const EcomSessionManager = require('../services/scraper/session/EcomSessionManager');
const logger             = require('../config/logger');

const ECOM_PLATFORMS = ['amazon', 'flipkart', 'meesho', 'shopsy'];

const router = express.Router();

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * POST /start
 * Enqueues a new daily-scrape job.
 * Body (optional): { targets: string[], cities: string[], sources: string[], force: boolean }
 *
 * force=true: clears today's ScrapedQuery records so the scraper re-discovers all combos
 *             (useful after a crash or when you want a fresh run on the same day)
 */
router.post('/start', authMiddleware, scraperLimiter, async (req, res, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const force = req.body.force === true;

    // ── Auto-recover stale 'running' jobs from crashes ────────────────────────
    // If the server crashed, ScraperJobs stay stuck in 'running' forever.
    // Any job that's been 'running' for more than 10 minutes without a heartbeat
    // is considered stalled — mark it 'partial' so new starts aren't blocked.
    const staleThreshold = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago
    await ScraperJob.updateMany(
      { status: 'running', startedAt: { $lt: staleThreshold } },
      { $set: { status: 'partial', completedAt: new Date() }, $push: { logs: 'Auto-closed: detected stale job on new start' } }
    );

    // ── Block genuinely active runs (started within last 10 min) ─────────────
    if (!force) {
      const existingRunning = await ScraperJob.findOne({
        jobDate: today,
        status: 'running',
        startedAt: { $gte: staleThreshold },
      }).lean();

      if (existingRunning) {
        return res.status(409).json({
          success: false,
          message: 'A scrape job is already running for today. Use force=true to override.',
          data: { jobId: existingRunning._id },
        });
      }
    }

    // ── force=true: clear today's ScrapedQuery so all combos re-run ──────────
    if (force) {
      const ScrapedQuery = require('../models/ScrapedQuery.model');
      const startOfDay = new Date(today + 'T00:00:00.000Z');
      const deleted = await ScrapedQuery.deleteMany({ lastScrapedAt: { $gte: startOfDay } });
      logger.info('scraper.routes: force-reset ScrapedQuery for today', { deleted: deleted.deletedCount });
    }

    const jobPayload = {
      triggeredBy:  req.user.id,
      triggeredAt:  new Date().toISOString(),
      targets:      req.body.targets    || [],
      cities:       req.body.cities     || [],
      sources:      req.body.sources    || [],
      ecommerce:    req.body.ecommerce  || null,
    };

    const job = await addScraperJob(jobPayload);

    logger.info('scraper.routes: job enqueued', { bullJobId: job.id, userId: req.user.id, force });

    return res.status(202).json({
      success: true,
      message: force ? 'Scrape job enqueued (fresh start — today\'s queries reset).' : 'Scrape job enqueued.',
      data: { jobId: job.id },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /stop
 * Attempts to drain / obliterate waiting jobs for the current day.
 * Running workers are not forcibly killed — they finish their current batch
 * and the ScraperJob doc is left as-is until the worker finalises it.
 */
router.post('/stop', authMiddleware, async (req, res, next) => {
  try {
    // Drain the BullMQ queue (removes waiting + delayed jobs only — does NOT remove active locks)
    // obliterate({ force: true }) would delete the active job's Redis lock, causing
    // "could not renew lock" errors in the running worker. Use drain() instead.
    await scraperQueue.drain(true).catch(() => {}); // drain waiting + delayed

    // Mark any 'running' jobs for today as 'partial' so the dashboard reflects reality
    const today = new Date().toISOString().slice(0, 10);
    const updated = await ScraperJob.updateMany(
      { jobDate: today, status: 'running' },
      { $set: { status: 'partial', completedAt: new Date() }, $push: { logs: 'Stopped by user: ' + req.user.id } }
    );

    logger.info('scraper.routes: stop requested', { userId: req.user.id, modified: updated.modifiedCount });

    return res.status(200).json({
      success: true,
      message: 'Scraper stopped. Any in-flight batch will finish naturally.',
      data: { jobsUpdated: updated.modifiedCount },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /status
 * Returns the most recent ScraperJob document.
 */
router.get('/status', authMiddleware, async (req, res, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);

    // First try today's job, fall back to most recent overall
    const job = await ScraperJob.findOne({ jobDate: today }).lean()
      || await ScraperJob.findOne().sort({ createdAt: -1 }).lean();

    // Also report queue depth
    const [waiting, active, failed] = await Promise.all([
      scraperQueue.getWaitingCount(),
      scraperQueue.getActiveCount(),
      scraperQueue.getFailedCount(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        job:   job || null,
        queue: { waiting, active, failed },
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /jobs
 * Query params: page (default 1), limit (default 20)
 * Returns paginated ScraperJob history, newest first.
 */
router.get('/jobs', authMiddleware, async (req, res, next) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page,  10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip  = (page - 1) * limit;

    const [jobs, total] = await Promise.all([
      ScraperJob.find()
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ScraperJob.countDocuments(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        jobs,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /dedup-stats
 * Returns deduplication statistics from DedupService (SeenLead collection).
 */
router.get('/dedup-stats', authMiddleware, async (req, res, next) => {
  try {
    const stats = await DedupService.getStats();

    return res.status(200).json({
      success: true,
      data: { stats },
    });
  } catch (err) {
    return next(err);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// E-commerce session management
// Allows injecting real browser cookies so scrapers bypass login/CAPTCHA walls.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /ecom-session
 * Returns session status for all e-commerce platforms.
 */
router.get('/ecom-session', authMiddleware, async (req, res, next) => {
  try {
    const env = require('../config/env');
    const statuses = await Promise.all(
      ECOM_PLATFORMS.map(async (platform) => {
        const ttl    = await EcomSessionManager.getSessionTTL(platform);
        const active = ttl > 0;
        const obj    = { platform, active, expiresInSeconds: active ? ttl : null };
        if (platform === 'amazon') {
          obj.autoLoginAvailable = !!(env.AMAZON_EMAIL && env.AMAZON_PASSWORD);
        }
        return obj;
      }),
    );
    return res.json({ success: true, data: statuses });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /ecom-session/:platform
 * Body: { cookies: [ { name, value, domain, path, ... } ] }
 *
 * Stores browser session cookies for the platform in Redis (12 h TTL).
 * How to get cookies: Log in to the site in Chrome → DevTools →
 *   Application → Cookies → right-click domain → copy all as JSON
 *   (or use a browser extension like "EditThisCookie" → Export).
 */
router.post('/ecom-session/:platform', authMiddleware, async (req, res, next) => {
  try {
    const platform = req.params.platform.toLowerCase();
    if (!ECOM_PLATFORMS.includes(platform)) {
      return res.status(400).json({ success: false, message: `Unknown platform "${platform}". Valid: ${ECOM_PLATFORMS.join(', ')}` });
    }

    const cookies = req.body.cookies;
    if (!Array.isArray(cookies) || cookies.length === 0) {
      return res.status(400).json({ success: false, message: 'Body must contain a non-empty "cookies" array' });
    }

    // Basic shape validation — each cookie needs at least name + value
    const invalid = cookies.filter((c) => !c.name || !c.value);
    if (invalid.length > 0) {
      return res.status(400).json({ success: false, message: `${invalid.length} cookies are missing "name" or "value"` });
    }

    await EcomSessionManager.saveSession(platform, cookies);
    logger.info(`scraper.routes: ecom session set for ${platform} (${cookies.length} cookies) by user ${req.user.id}`);

    return res.json({ success: true, message: `Session saved for ${platform}. Expires in 12 hours.`, data: { platform, cookieCount: cookies.length } });
  } catch (err) {
    return next(err);
  }
});

/**
 * DELETE /ecom-session/:platform
 * Clears the stored session so the scraper falls back to anonymous mode.
 */
router.delete('/ecom-session/:platform', authMiddleware, async (req, res, next) => {
  try {
    const platform = req.params.platform.toLowerCase();
    if (!ECOM_PLATFORMS.includes(platform)) {
      return res.status(400).json({ success: false, message: `Unknown platform "${platform}"` });
    }
    await EcomSessionManager.clearSession(platform);
    return res.json({ success: true, message: `Session cleared for ${platform}` });
  } catch (err) {
    return next(err);
  }
});

// ─── Scraper Config (mode + keyword list) ─────────────────────────────────────

/**
 * GET /config
 * Returns the stored scraper config, bootstrapping defaults on first access.
 */
router.get('/config', authMiddleware, async (req, res, next) => {
  try {
    const ScraperConfig = require('../models/ScraperConfig.model');
    const ScraperOrchestrator = require('../services/scraper/ScraperOrchestrator');

    let config = await ScraperConfig.findOne().lean();
    if (!config) {
      const defaults = ScraperOrchestrator.getDefaultCategories();
      config = await ScraperConfig.create({
        mode: 'integrated',
        integratedCategories: defaults,
        integratedPageTarget: 'all',
        platforms: {
          amazon:   { enabled: true, categories: [], pageTarget: 'all' },
          flipkart: { enabled: true, categories: [], pageTarget: 'all' },
          meesho:   { enabled: true, categories: [], pageTarget: 'all' },
          shopsy:   { enabled: true, categories: [], pageTarget: 'all' },
        },
      });
    }
    return res.json({ success: true, data: config });
  } catch (err) {
    return next(err);
  }
});

/**
 * PUT /config
 * Saves mode, keyword list, and per-platform manual config.
 */
router.put('/config', authMiddleware, async (req, res, next) => {
  try {
    const ScraperConfig = require('../models/ScraperConfig.model');
    const { mode, integratedCategories, integratedPageTarget, platforms } = req.body;
    const config = await ScraperConfig.findOneAndUpdate(
      {},
      { mode, integratedCategories, integratedPageTarget, platforms },
      { new: true, upsert: true, runValidators: true }
    );
    return res.json({ success: true, data: config });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /config/reset
 * Resets integratedCategories back to the hardcoded defaults.
 */
router.post('/config/reset', authMiddleware, async (req, res, next) => {
  try {
    const ScraperConfig = require('../models/ScraperConfig.model');
    const ScraperOrchestrator = require('../services/scraper/ScraperOrchestrator');
    const defaults = ScraperOrchestrator.getDefaultCategories();
    const config = await ScraperConfig.findOneAndUpdate(
      {},
      { $set: { integratedCategories: defaults } },
      { new: true, upsert: true }
    );
    return res.json({ success: true, data: config });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
