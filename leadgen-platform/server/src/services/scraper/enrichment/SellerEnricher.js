'use strict';

/**
 * SellerEnricher — given a seller name and category, enriches it with contact
 * info (phone, email, website) via:
 *   1. Google plain search (snippets + knowledge panel)
 *   2. Google Maps search (business listing phone) — fallback when (1) yields nothing
 *   3. Official website heuristic — first non-Google/Amazon link from (1)
 */

let puppeteer;
let StealthPlugin;
try {
  puppeteer    = require('puppeteer-extra');
  StealthPlugin = require('puppeteer-extra-plugin-stealth');
  puppeteer.use(StealthPlugin());
} catch (e) {
  puppeteer    = null;
  StealthPlugin = null;
}

let logger;
try { logger = require('../../../config/logger'); }
catch (_) {
  logger = {
    info:  (...a) => console.info('[SellerEnricher]', ...a),
    warn:  (...a) => console.warn('[SellerEnricher]', ...a),
    error: (...a) => console.error('[SellerEnricher]', ...a),
    debug: (...a) => console.debug('[SellerEnricher]', ...a),
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function delay(minMs, maxMs) {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractPhone(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/[\s\-().+]/g, '');
  let m = cleaned.match(/[6-9]\d{9}/);
  if (m) return m[0];
  m = cleaned.match(/0[2-9]\d{8,9}/);
  if (m) return m[0];
  return null;
}

function extractEmail(text) {
  if (!text) return null;
  const m = String(text).match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
  return m ? m[0].toLowerCase() : null;
}

function parseResultLink(href) {
  if (!href) return null;
  try {
    const u = new URL(href);
    const q = u.searchParams.get('q') || u.searchParams.get('url');
    if (q) return q;
    if (!href.includes('google.com')) return href;
  } catch (_) { /* ignore */ }
  return null;
}

function isUsefulWebsite(url) {
  if (!url) return false;
  const skip = ['google.', 'amazon.', 'flipkart.', 'meesho.', 'shopsy.', 'facebook.',
                 'youtube.', 'twitter.', 'instagram.', 'linkedin.', 'justdial.',
                 'indiamart.', 'tradeindia.', 'sulekha.', 'wikipedia.'];
  return !skip.some(s => url.includes(s));
}

// ── Main class ─────────────────────────────────────────────────────────────────

class SellerEnricher {
  constructor() {
    this.browser = null;
    // >0 while an external caller (beginSession/endSession) wants the browser
    // kept alive across multiple enrichBatch() calls. Without this, every
    // single enrichBatch() call launched + closed its OWN full Chrome
    // process tree (~5-8 OS processes per launch — renderer, GPU, network
    // service, crashpad, etc.), and with a batch firing every ~20-30s across
    // 3 concurrent platforms, leftover/slow-to-reap processes accumulated to
    // 50-70+ within minutes and drove free memory to <1GB. Now a caller can
    // wrap a whole category's worth of batches in one beginSession()/
    // endSession() pair so only ONE browser launch happens per category.
    this._sessionDepth = 0;
  }

  async _launchBrowser() {
    if (this.browser) return this.browser; // reuse if a session already has one open
    if (!puppeteer) throw new Error('puppeteer-extra is not installed');
    const headless = process.env.SCRAPER_HEADLESS !== 'false';
    await delay(500, 1500);
    this.browser = await puppeteer.launch({
      headless,
      protocolTimeout: 120_000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu',
        '--disable-crash-reporter',
        '--disable-crashpad',
        '--window-size=1280,800',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--lang=en-IN,en',
      ],
    });
    return this.browser;
  }

  /** Closes the browser UNLESS a session (beginSession) is holding it open. */
  async _closeBrowser() {
    if (this._sessionDepth > 0) return;
    await this._forceCloseBrowser();
  }

  async _forceCloseBrowser() {
    if (!this.browser) return;
    const proc = this.browser.process();
    try {
      await Promise.race([
        this.browser.close(),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
    } catch (_) {}
    // Force-kill Chrome process group to prevent zombie accumulation
    if (proc && !proc.killed) {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }
    this.browser = null;
  }

  /**
   * Call before a batch of enrichBatch() calls (e.g. all batches for one
   * scrape category) to keep ONE browser alive across all of them instead of
   * relaunching per-batch. Always pair with endSession() — use try/finally.
   * Safe to nest (reference-counted).
   */
  async beginSession() {
    this._sessionDepth += 1;
    await this._launchBrowser();
  }

  /** Ends a beginSession() — closes the browser once the last session ends. */
  async endSession() {
    this._sessionDepth = Math.max(0, this._sessionDepth - 1);
    if (this._sessionDepth === 0) {
      await this._forceCloseBrowser();
    }
  }

  async _newPage() {
    if (!this.browser) await this._launchBrowser();
    let page;
    try {
      page = await this.browser.newPage();
    } catch (err) {
      // Browser is stuck (Target.createTarget timed out) — force-kill it so
      // the next enrichBatch() call launches a fresh browser instead of
      // reusing this dead one forever.
      if (err.message && err.message.includes('Target.createTarget')) {
        await this._forceCloseBrowser();
      }
      throw err;
    }
    const userAgents = [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    ];
    await page.setUserAgent(userAgents[Math.floor(Math.random() * userAgents.length)]);
    await page.setViewport({ width: 1280, height: 800 });
    page.setDefaultNavigationTimeout(30_000);
    page.setDefaultTimeout(20_000);
    return page;
  }

  // ── Strategy 1: Plain Google search ─────────────────────────────────────────

  async _searchGoogle(page, query) {
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=en&gl=IN`;
    logger.debug('[SellerEnricher] Google: ' + query);

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await delay(1000, 2000);

      const data = await page.evaluate(() => {
        const snippetSelectors = [
          'div.VwiC3b',
          'span.hgKElc',
          'div.IsZvec',
          'div.s3v9rd',
          'div.MUxGbd',
          'span.LrzXr',      // knowledge panel phone
          'span.zdMJNc',
          '[data-attrid*="phone"]',
        ];

        let allText = '';
        snippetSelectors.forEach((sel) => {
          document.querySelectorAll(sel).forEach((el) => {
            allText += ' ' + (el.innerText || el.textContent || '');
          });
        });

        const kp = document.querySelector('#rhs, [data-attrid="kc:/collection/knowledge_panels/has_profile:phone"]');
        if (kp) allText += ' ' + (kp.innerText || '');

        const websites = [];
        document.querySelectorAll('a[href]').forEach((a) => {
          const href = a.getAttribute('href') || '';
          if (href.startsWith('/url?') || (href.startsWith('http') && !href.includes('google.com'))) {
            websites.push(href);
          }
        });

        return { rawText: allText, websites };
      });

      const phoneMatches   = data.rawText.replace(/[\s\-().]/g, '').match(/[6-9]\d{9}/g) || [];
      const landlineMatches = data.rawText.replace(/[\s\-().]/g, '').match(/0[2-9]\d{8,9}/g) || [];
      const emailMatches   = data.rawText.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
      const parsedSites    = data.websites
        .map(parseResultLink)
        .filter(Boolean)
        .filter((u) => u.startsWith('http') && !u.includes('google.com') && !u.includes('gstatic'));

      return {
        phones:   [...new Set([...phoneMatches, ...landlineMatches])],
        emails:   [...new Set(emailMatches.map((e) => e.toLowerCase()))],
        websites: [...new Set(parsedSites)],
      };
    } catch (err) {
      logger.warn('[SellerEnricher] Google search failed: ' + err.message);
      return { phones: [], emails: [], websites: [] };
    }
  }

  // ── Strategy 2: Google Maps search ──────────────────────────────────────────

  async _searchGoogleMaps(page, sellerName) {
    const query = `${sellerName} India`;
    const url   = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
    logger.debug('[SellerEnricher] Google Maps: ' + query);

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await delay(2000, 3500);

      // Click first result in the list panel if present
      const firstResult = await page.$('a.hfpxzc, [data-result-index="0"] a, .Nv2PK a');
      if (firstResult) {
        await firstResult.click().catch(() => {});
        await delay(1500, 2500);
      }

      const data = await page.evaluate(() => {
        let allText = document.body.innerText || '';

        // Maps business detail panel — phone number elements
        const phoneSelectors = [
          '[data-tooltip="Copy phone number"]',
          'button[data-item-id*="phone"]',
          'span[aria-label*="phone" i]',
          'a[href^="tel:"]',
          '.Io6YTe.fontBodyMedium',   // Maps detail card text rows
        ];
        phoneSelectors.forEach((sel) => {
          document.querySelectorAll(sel).forEach((el) => {
            allText += ' ' + (el.innerText || el.textContent || el.getAttribute('href') || '');
          });
        });

        // Website link in Maps panel
        const websites = [];
        document.querySelectorAll('a[data-item-id*="authority"], a[href*="http"][aria-label*="website" i]').forEach((a) => {
          const href = a.getAttribute('href') || a.getAttribute('data-url') || '';
          if (href.startsWith('http')) websites.push(href);
        });

        // tel: href links
        document.querySelectorAll('a[href^="tel:"]').forEach((a) => {
          allText += ' ' + a.getAttribute('href').replace('tel:', '');
        });

        return { rawText: allText, websites };
      });

      const phoneMatches = data.rawText.replace(/[\s\-().+]/g, '').match(/[6-9]\d{9}/g) || [];
      const parsedSites  = [...new Set(data.websites.filter(u => isUsefulWebsite(u)))];

      logger.debug(`[SellerEnricher] Maps result for "${sellerName}": ${phoneMatches.length} phones, ${parsedSites.length} sites`);

      return {
        phones:   [...new Set(phoneMatches)],
        emails:   [],
        websites: parsedSites,
      };
    } catch (err) {
      logger.warn('[SellerEnricher] Google Maps search failed: ' + err.message);
      return { phones: [], emails: [], websites: [] };
    }
  }

  // ── Strategy 3: Official website from seller name ────────────────────────────

  async _findWebsite(page, sellerName) {
    const query = `"${sellerName}" official website India`;
    const r     = await this._searchGoogle(page, query);
    const site  = (r.websites || []).find(isUsefulWebsite);
    return site || null;
  }

  // ── Public API ───────────────────────────────────────────────────────────────

  /**
   * Core enrichment logic against an already-open page. No browser lifecycle
   * management here — callers (`enrich`, `enrichBatch`) own that, so this can
   * run concurrently across many pages sharing ONE browser instance.
   * @private
   */
  async _enrichOnePage(page, sellerName, category) {
    const emptyResult = {
      businessName: sellerName,
      phone: null, email: null, website: null, address: null, city: '',
      category, source: 'ecommerce_enriched',
    };

    if (!sellerName || sellerName.trim().length < 3) return emptyResult;

    logger.info(`[SellerEnricher] Enriching: "${sellerName}" (${category})`);

    const allPhones   = [];
    const allEmails   = [];
    const allWebsites = [];

    try {
      // ── Step 1: Google plain search ──────────────────────────────────────────
      const r1 = await this._searchGoogle(page, `${sellerName} contact number India`);
      allPhones.push(...r1.phones);
      allEmails.push(...r1.emails);
      allWebsites.push(...r1.websites);

      const r2 = await this._searchGoogle(page, `${sellerName} ${category} phone number`);
      allPhones.push(...r2.phones);
      allEmails.push(...r2.emails);
      allWebsites.push(...r2.websites);

      // ── Step 2: Google Maps fallback if no phone yet ─────────────────────────
      const uniquePhones = [...new Set(allPhones)];
      if (uniquePhones.length === 0) {
        logger.info(`[SellerEnricher] No phone from Google — trying Google Maps for "${sellerName}"`);
        const rm = await this._searchGoogleMaps(page, sellerName);
        allPhones.push(...rm.phones);
        allWebsites.push(...rm.websites);
      }

      // ── Step 3: Find official website if still missing ───────────────────────
      const usefulSites = [...new Set(allWebsites)].filter(isUsefulWebsite);
      if (usefulSites.length === 0) {
        const site = await this._findWebsite(page, sellerName);
        if (site) allWebsites.push(site);
      }

      const phone   = [...new Set(allPhones)][0]   || null;
      const email   = [...new Set(allEmails)][0]   || null;
      const website = [...new Set(allWebsites)].find(isUsefulWebsite) || null;

      logger.info(
        `[SellerEnricher] Done "${sellerName}": phone=${phone||'—'} email=${email||'—'} website=${website||'—'}`
      );

      return {
        businessName: sellerName, phone, email, website,
        address: null, city: '', category, source: 'ecommerce_enriched',
      };

    } catch (err) {
      logger.error('[SellerEnricher] Failed for "' + sellerName + '": ' + err.message);
      return emptyResult;
    }
  }

  /**
   * Standalone single-seller enrichment — launches + closes its own browser.
   * Kept for any external/manual callers; the hot path (`enrichBatch`) does
   * NOT use this, since launching a fresh browser per seller was the single
   * biggest source of latency (~2-4s wasted per seller on top of search time).
   */
  async enrich({ sellerName, category }) {
    try {
      await this._launchBrowser();
      const page = await this._newPage();
      try {
        return await this._enrichOnePage(page, sellerName, category);
      } finally {
        await page.close().catch(() => {});
      }
    } finally {
      await this._closeBrowser();
    }
  }

  /**
   * Enriches a batch of sellers CONCURRENTLY — one shared browser, one tab
   * (page) per seller, all running in parallel via Promise.all. Previously
   * this ran sequentially with launch+close-a-whole-browser per seller PLUS
   * an artificial 2-4s delay between each — by far the biggest bottleneck in
   * the entire e-commerce pipeline. This is ~4-5x faster for a batch of 5.
   */
  async enrichBatch(sellers) {
    await this._launchBrowser();
    try {
      const results = await Promise.all(
        sellers.map(async ({ sellerName, category }) => {
          const page = await this._newPage();
          try {
            return await this._enrichOnePage(page, sellerName, category);
          } finally {
            await page.close().catch(() => {});
          }
        })
      );
      return results;
    } finally {
      await this._closeBrowser();
    }
  }
}

module.exports = new SellerEnricher();
