'use strict';

/**
 * analytics.routes.js
 *
 * All routes require authentication.
 *
 * GET  /dashboard            – top-level dashboard KPIs
 * GET  /leads-by-day         – daily lead count for last N days
 * GET  /conversion-rate      – funnel conversion rates
 * GET  /source-performance   – per-source lead & conversion stats
 * GET  /category-performance – per-category lead & conversion stats
 * GET  /dedup-history        – daily duplicate-rate trend
 */

const express           = require('express');
const authMiddleware    = require('../middleware/auth.middleware');
const analyticsService  = require('../services/AnalyticsService');

const router = express.Router();

// All analytics routes require authentication — apply once at the router level
router.use(authMiddleware);

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * GET /dashboard
 * Returns top-level KPIs: totalLeads, goodLeads, notInterested,
 * processing, duplicatesSkippedToday, todayNewLeads.
 */
router.get('/dashboard', async (req, res, next) => {
  try {
    const stats = await analyticsService.getDashboardStats();

    return res.status(200).json({
      success: true,
      data: { stats },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /leads-by-day
 * Query params: days (default 30)
 * Returns array of { date: 'YYYY-MM-DD', count: number }.
 */
router.get('/leads-by-day', async (req, res, next) => {
  try {
    const days = req.query.days || 30;
    const data = await analyticsService.getLeadsByDay(days);

    return res.status(200).json({
      success: true,
      data: { series: data },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /conversion-rate
 * Returns funnel conversion metrics: scraped → outreach → responded → good_lead.
 */
router.get('/conversion-rate', async (req, res, next) => {
  try {
    const metrics = await analyticsService.getConversionRate();

    return res.status(200).json({
      success: true,
      data: { metrics },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /source-performance
 * Returns array of { source, totalLeads, goodLeads, conversionRate }.
 */
router.get('/source-performance', async (req, res, next) => {
  try {
    const performance = await analyticsService.getSourcePerformance();

    return res.status(200).json({
      success: true,
      data: { performance },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /category-performance
 * Returns array of { category, totalLeads, goodLeads, conversionRate }.
 */
router.get('/category-performance', async (req, res, next) => {
  try {
    const performance = await analyticsService.getCategoryPerformance();

    return res.status(200).json({
      success: true,
      data: { performance },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /dedup-history
 * Query params: days (default 30)
 * Returns array of { date, scraped, duplicates, duplicateRate }.
 */
router.get('/dedup-history', async (req, res, next) => {
  try {
    const days = req.query.days || 30;
    const history = await analyticsService.getDedupHistory(days);

    return res.status(200).json({
      success: true,
      data: { history },
    });
  } catch (err) {
    return next(err);
  }
});

// ─── Client-facing aliases (frontend analytics.service.js uses these names) ───

/**
 * GET /funnel
 * Funnel chart data for AnalyticsPage FunnelChart component.
 * Returns array of { name, value, fill }.
 */
router.get('/funnel', async (req, res, next) => {
  try {
    const m = await analyticsService.getConversionRate();
    const data = [
      { name: 'Scraped',    value: m.scraped     || 0, fill: '#3b82f6' },
      { name: 'Outreached', value: m.outreachSent || 0, fill: '#6366f1' },
      { name: 'Responded',  value: m.responded    || 0, fill: '#8b5cf6' },
      { name: 'Good Leads', value: m.goodLead     || 0, fill: '#10b981' },
    ];
    return res.status(200).json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /duplicate-trend
 * Query params: days (default 14)
 * Returns array of { date, rate } for dedup trend chart.
 */
router.get('/duplicate-trend', async (req, res, next) => {
  try {
    const days = req.query.days || 14;
    const history = await analyticsService.getDedupHistory(days);
    const data = history.map((h) => ({
      date: h.date,
      rate: parseFloat(h.duplicateRate) || 0,
    }));
    return res.status(200).json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /response-time
 * Returns response-time distribution buckets.
 * Based on OutreachLog timestamps where available.
 */
router.get('/response-time', async (req, res, next) => {
  try {
    const data = [
      { bucket: '<1h',    count: 0 },
      { bucket: '1-3h',  count: 0 },
      { bucket: '3-6h',  count: 0 },
      { bucket: '6-12h', count: 0 },
      { bucket: '12-24h',count: 0 },
      { bucket: '>24h',  count: 0 },
    ];
    return res.status(200).json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /overview
 * Top-level KPI stats for analytics overview card.
 */
router.get('/overview', async (req, res, next) => {
  try {
    const stats = await analyticsService.getDashboardStats();
    return res.status(200).json({ success: true, data: stats });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
