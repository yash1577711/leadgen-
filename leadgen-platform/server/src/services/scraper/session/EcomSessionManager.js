'use strict';

/**
 * EcomSessionManager
 *
 * Redis-backed browser session (cookie) storage for e-commerce scrapers.
 *
 * Problem: Amazon, Flipkart, Meesho, Shopsy all show CAPTCHAs / login walls
 * when they detect automated traffic. Injecting real browser session cookies
 * from a previously-logged-in browser bypasses most of these checks.
 *
 * Two ways to populate a session:
 *  1. Amazon only — automatic: set AMAZON_EMAIL + AMAZON_PASSWORD in .env and
 *     call loginAmazon(page).  Works as long as Amazon doesn't require OTP/MFA.
 *  2. All platforms — manual: user logs into the site in their own browser,
 *     exports cookies via DevTools → Application → Cookies → Copy as JSON,
 *     then POSTs them to POST /api/v1/scraper/ecom-session/:platform.
 *
 * Session cookies are cached in Redis with a 12-hour TTL.
 */

let logger;
try { logger = require('../../../config/logger'); }
catch (_) { logger = console; }

const SESSION_TTL = 12 * 60 * 60; // 12 h in seconds

// ── Block-detection regexes per platform ─────────────────────────────────────
const BLOCK_PATTERNS = {
  amazon: [
    /Enter the characters you see below/i,
    /Type the characters you see in this image/i,
    /api-services-support@amazon\.com/i,
    /validateCaptcha/i,
    /Robot Check/i,
    /make sure you.re not a robot/i,
    /Sorry, we just need to make sure/i,
  ],
  flipkart: [
    /Access Denied/i,
    /Something went wrong\. Please try again/i,
    /We.ll notify you when it.s back in stock/i,  // full-page login wall variant
  ],
  meesho: [
    /Download the app to continue/i,
    /Continue in app/i,
    /Open in app/i,
  ],
  shopsy: [
    /Access Denied/i,
    /Please verify you.re a human/i,
    /Cloudflare/i,
  ],
};

class EcomSessionManager {
  constructor() {
    this._redis = null;
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  _redis_get() {
    if (!this._redis) {
      this._redis = require('../../../config/redis'); // lazy — avoids circular require at boot
    }
    return this._redis;
  }

  _key(platform) {
    return `ecom_session:${platform.toLowerCase()}`;
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Retrieve stored cookies for a platform.
   * @returns {Promise<object[]|null>} Array of Puppeteer cookie objects, or null.
   */
  async getSession(platform) {
    try {
      const raw = await this._redis_get().get(this._key(platform));
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      logger.warn('[EcomSession] getSession error: ' + err.message);
      return null;
    }
  }

  /**
   * Store cookies for a platform (overwrites existing; 12 h TTL).
   * @param {string}   platform
   * @param {object[]} cookies - Puppeteer cookie objects
   */
  async saveSession(platform, cookies) {
    try {
      await this._redis_get().set(
        this._key(platform),
        JSON.stringify(cookies),
        'EX',
        SESSION_TTL,
      );
      logger.info(`[EcomSession] Saved ${cookies.length} cookies for ${platform}`);
    } catch (err) {
      logger.warn('[EcomSession] saveSession error: ' + err.message);
    }
  }

  /** Delete stored session for a platform. */
  async clearSession(platform) {
    try {
      await this._redis_get().del(this._key(platform));
      logger.info('[EcomSession] Cleared session for ' + platform);
    } catch (err) {
      logger.warn('[EcomSession] clearSession error: ' + err.message);
    }
  }

  /** Returns true if a non-expired session exists in Redis. */
  async hasSession(platform) {
    try {
      return (await this._redis_get().exists(this._key(platform))) === 1;
    } catch (_) {
      return false;
    }
  }

  /**
   * Remaining TTL in seconds.
   * -2 = key not found, -1 = no TTL set (shouldn't happen), ≥0 = seconds remaining.
   */
  async getSessionTTL(platform) {
    try {
      return await this._redis_get().ttl(this._key(platform));
    } catch (_) {
      return -2;
    }
  }

  /**
   * Inject stored session cookies into a Puppeteer page.
   * Must be called BEFORE page.goto() for cookies to apply.
   * @returns {Promise<boolean>} true if cookies were injected.
   */
  async injectSession(page, platform) {
    const cookies = await this.getSession(platform);
    if (!cookies || cookies.length === 0) return false;
    try {
      await page.setCookie(...cookies);
      logger.info(`[EcomSession] Injected ${cookies.length} cookies into page for ${platform}`);
      return true;
    } catch (err) {
      logger.warn(`[EcomSession] Failed to inject cookies for ${platform}: ` + err.message);
      return false;
    }
  }

  /**
   * Extract cookies from a Puppeteer page and store them.
   * Call after a successful login to persist the session.
   */
  async captureAndSave(page, platform) {
    const cookies = await page.cookies();
    if (cookies.length > 0) await this.saveSession(platform, cookies);
    return cookies;
  }

  /**
   * Detect if the current page is a bot-check / login wall for the given platform.
   * @param {string} platform
   * @param {string} html     - full page HTML (from page.content())
   * @param {string} [url]    - current URL (from page.url())
   */
  isBlocked(platform, html, url = '') {
    const patterns = BLOCK_PATTERNS[platform.toLowerCase()] || [];
    const target   = html + ' ' + url;
    return patterns.some((rx) => rx.test(target));
  }

  // ── Amazon auto-login ─────────────────────────────────────────────────────

  /**
   * Attempt automatic Amazon.in login using AMAZON_EMAIL / AMAZON_PASSWORD.
   * Works only when MFA / OTP is NOT required for the account.
   * On success, saves the resulting session cookies to Redis.
   *
   * @param {import('puppeteer').Page} page - An open Puppeteer page (already navigated elsewhere)
   * @returns {Promise<boolean>}
   */
  async loginAmazon(page) {
    let env;
    try { env = require('../../../config/env'); } catch (_) { env = process.env; }

    const email    = env.AMAZON_EMAIL    || process.env.AMAZON_EMAIL    || '';
    const password = env.AMAZON_PASSWORD || process.env.AMAZON_PASSWORD || '';

    if (!email || !password) {
      logger.warn('[EcomSession] Amazon auto-login skipped: AMAZON_EMAIL / AMAZON_PASSWORD not in env');
      return false;
    }

    logger.info('[EcomSession] Starting Amazon auto-login for ' + email);

    try {
      await page.goto(
        'https://www.amazon.in/ap/signin?openid.mode=checkid_setup' +
        '&openid.ns=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0' +
        '&openid.claimed_id=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select' +
        '&openid.pape.max_auth_age=0' +
        '&openid.return_to=https%3A%2F%2Fwww.amazon.in%2F',
        { waitUntil: 'domcontentloaded', timeout: 30_000 },
      );

      // — Email step —
      await page.waitForSelector('#ap_email', { timeout: 12_000 });
      await page.click('#ap_email', { clickCount: 3 });
      await page.type('#ap_email', email, { delay: 70 });

      const continueBtn = await page.$('#continue');
      if (continueBtn) {
        await continueBtn.click();
        await page.waitForSelector('#ap_password', { timeout: 12_000 });
      }

      // — Password step —
      await page.waitForSelector('#ap_password', { timeout: 12_000 });
      await page.type('#ap_password', password, { delay: 70 });
      await page.click('#signInSubmit');

      await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});

      const url  = page.url();
      const html = await page.content();

      // OTP / MFA required — cannot proceed automatically
      if (/\/ap\/mfa|\/ap\/cvf|otp|verification|auth-challenge/i.test(url)) {
        logger.warn('[EcomSession] Amazon login: OTP/MFA required — cannot auto-login. ' +
          'Disable 2-step verification on your Amazon account or use manual cookie import.');
        return false;
      }

      // Still blocked after login
      if (this.isBlocked('amazon', html, url)) {
        logger.warn('[EcomSession] Amazon login: still showing CAPTCHA/block page after login attempt');
        return false;
      }

      // Success — save cookies
      await this.captureAndSave(page, 'amazon');
      logger.info('[EcomSession] Amazon auto-login successful — session saved');
      return true;

    } catch (err) {
      logger.error('[EcomSession] Amazon auto-login error: ' + err.message);
      return false;
    }
  }
}

module.exports = new EcomSessionManager();
