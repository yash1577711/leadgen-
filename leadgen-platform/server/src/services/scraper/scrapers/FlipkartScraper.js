'use strict';

/**
 * FlipkartScraper
 *
 * Strategy (same as MeeshoScraper):
 *  Pass 1 — Collect product page URLs from search results (pages 12-18)
 *            Flipkart search pages DON'T show seller names — only product titles and prices.
 *            Seller name only appears on individual product detail pages.
 *  Pass 2 — Visit each product page → extract "Sold by: <name>" seller info
 *  Pass 3 — Also extract phone / email / address if shown
 *
 * Session cookies improve results — set via Settings → E-com Sessions → Flipkart.
 * Without cookies, Flipkart may show a login popup but still renders product cards.
 */

const BaseScraper        = require('./BaseScraper');
const EcomSessionManager = require('../session/EcomSessionManager');

let logger;
try { logger = require('../../../config/logger'); }
catch (_) { logger = console; }

const PAGE_SETS = {
  early: [1, 2, 3, 4, 5, 6], // pages 1-7 are safe on Flipkart; richer seller variety
  mid:   [5, 6, 7, 8],
  last:  [12, 14, 16, 18],
  both:  [5, 7, 12, 15],
  all:   [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
};

// Flipkart only shows seller name on individual product pages (not search
// results), so this directly controls how many unique sellers get discovered
// per category — the main lever for "more leads" on this platform.
const PRODUCTS_TO_VISIT_PER_PAGE = 5;

class FlipkartScraper extends BaseScraper {
  constructor() { super('flipkart'); }

  // ── Dismiss Flipkart login popup ─────────────────────────────────────────────
  async _dismissPopup(pg) {
    await pg.evaluate(() => {
      const sels = [
        'button._2KpZ6l._2doB4z',
        'button[class*="close" i]',
        '._3Mi20_',
        '._1UoZlX',
        '[class*="modal"] button[class*="close" i]',
        'button[aria-label="close" i]',
        'button[aria-label="Close"]',
      ];
      for (const sel of sels) {
        const btn = document.querySelector(sel);
        if (btn) { btn.click(); break; }
      }
    }).catch(() => {});
    await new Promise(r => setTimeout(r, 500));
  }

  // ── Visit ONE product page and extract seller info ────────────────────────────
  async _visitProductPage(pg, productUrl) {
    const empty = { sellerName: null, phone: null, email: null, address: null };
    try {
      await EcomSessionManager.injectSession(pg, 'flipkart');
      await this.navigate(pg, productUrl);
      await this.randomDelay(1500, 2500);
      await this._dismissPopup(pg);

      const result = await pg.evaluate(() => {
        const data = { sellerName: null, phone: null, email: null, address: null };
        const allText = document.body.innerText || '';

        // ── Seller name from product page ──────────────────────────────────────
        // Method 1: dedicated seller elements (class names vary by Flipkart version)
        const sellerEls = document.querySelectorAll(
          '.s1Q9rs, ._2WkVRV, ._2B099V, ._3YhLQA, .IRpwTa,' +
          '[class*="sellerName" i], [class*="seller-name" i],' +
          '[class*="SellerName"], [class*="seller_name"]'
        );
        for (const el of sellerEls) {
          const t = el.textContent.trim();
          if (t.length >= 3 && !/^(Seller|Sold by|Brand)/i.test(t)) {
            data.sellerName = t;
            break;
          }
          if (/^(Seller|Sold by)[:\s]+/i.test(t)) {
            data.sellerName = t.replace(/^(Seller|Sold by)[:\s]+/i, '').trim();
            break;
          }
        }

        // Method 2: "Sold by" / "Fulfilled by" / "Seller:" text pattern
        if (!data.sellerName) {
          const m = allText.match(
            /(?:Sold by|Fulfilled by|Seller)[:\s]+([A-Za-z0-9 &'.,-]{3,60})(?:\n|$)/im
          );
          if (m) data.sellerName = m[1].trim();
        }

        // Method 3: look for seller info in structured seller-section elements
        if (!data.sellerName) {
          const candidates = document.querySelectorAll(
            '.s1Q9rs, ._2B099V, ._3YhLQA, .IRpwTa, [class*="sellerN"], [class*="SellerN"]'
          );
          for (const el of candidates) {
            const t = el.textContent.trim();
            // Must be short (≤40 chars), not a sentence, contain at least one capital-starting word
            if (t.length < 2 || t.length > 40 || t.split(/\s+/).length > 5) continue;
            const lcWords = t.split(/\s+/).filter(w => /^[a-z]/.test(w));
            if (lcWords.length > 1) continue;
            if (/^(Seller|Sold|Brand|Flipkart|N\/A)$/i.test(t)) continue;
            data.sellerName = t;
            break;
          }
        }

        // ── Contact info from product page (rare but possible) ─────────────────
        const phoneM = allText.replace(/[\s\-().]/g, '').match(/[6-9]\d{9}/);
        if (phoneM) data.phone = phoneM[0];

        const emailM = allText.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
        if (emailM && !emailM[0].includes('flipkart')) data.email = emailM[0].toLowerCase();

        const addrM = allText.match(/(?:Address|Location)[:\s]+([^\n]{10,80})/i);
        if (addrM) data.address = addrM[1].trim();

        return data;
      });

      logger.debug(`[FlipkartScraper] Product page: seller="${result.sellerName}"`);
      return result;
    } catch (e) {
      logger.warn('[FlipkartScraper] Product page error: ' + e.message);
      return empty;
    }
  }

  // ── Main scrape ──────────────────────────────────────────────────────────────
  async scrape({ category, pageTarget = 'last' }) {
    const keyword    = category ? category.replace(/_/g, ' ').trim() : 'products';
    const pages      = PAGE_SETS[pageTarget] || PAGE_SETS.last;
    const productUrls = [];

    logger.info(`[FlipkartScraper] Start: category="${category}" pages=${JSON.stringify(pages)}`);

    try {
      await this.launchBrowser();

      // ── PASS 1: Collect product URLs from search pages ─────────────────────
      for (const pageNum of pages) {
        const url = `https://www.flipkart.com/search?q=${encodeURIComponent(keyword)}&page=${pageNum}`;
        logger.info(`[FlipkartScraper] Search page ${pageNum}`);

        let pg = null;
        try {
          pg = await this.newPage();
          await pg.setExtraHTTPHeaders({
            'Accept-Language': 'en-IN,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          });
          await EcomSessionManager.injectSession(pg, 'flipkart');
          await this.navigate(pg, url);

          // Wait for any product link to appear
          await pg.waitForSelector('a[href*="/p/"]', { timeout: 20_000 }).catch(() => {});
          await this.randomDelay(1500, 2500);

          const html = await pg.content();
          const cur  = pg.url();

          if (EcomSessionManager.isBlocked('flipkart', html, cur)) {
            logger.warn(`[FlipkartScraper] Blocked page ${pageNum} — add Flipkart cookies via Settings → E-com Sessions`);
          }

          // Dismiss popup regardless
          await this._dismissPopup(pg);

          // Collect product links — Flipkart product URLs contain /p/ in the path
          const links = await pg.evaluate(() => {
            const hrefs = [];
            const seen  = new Set();
            document.querySelectorAll('a[href]').forEach((a) => {
              const href = a.getAttribute('href') || '';
              if (!href.includes('/p/')) return;
              const full = href.startsWith('http')
                ? href
                : 'https://www.flipkart.com' + href;
              const base = full.split('?')[0];
              if (!seen.has(base)) { seen.add(base); hrefs.push(full); }
            });
            return hrefs.slice(0, 20);
          });

          logger.info(`[FlipkartScraper] Page ${pageNum} → ${links.length} product URLs`);
          productUrls.push(...links.map(u => ({ url: u, pageNum, category })));

        } catch (e) {
          logger.warn(`[FlipkartScraper] Page ${pageNum} error: ` + e.message);
        } finally {
          if (pg) try { await pg.close(); } catch (_) {}
        }

        await this.randomDelay(2000, 3500);
      }

      if (productUrls.length === 0) {
        logger.warn('[FlipkartScraper] No product URLs collected — Flipkart may be blocking. Add session cookies via Settings → E-com Sessions → Flipkart');
        return [];
      }

      // ── PASS 2: Visit product pages for seller info — CONCURRENT batches ───
      // Previously this was sequential (one shared page, ~1.2-2.5s artificial
      // delay between each) — with PRODUCTS_TO_VISIT_PER_PAGE=15 across 10
      // pages that's 150 sequential visits, ~14 minutes for ONE category.
      // Each visit gets its own tab in the same shared browser (like
      // SellerEnricher.enrichBatch), so a batch of N costs about the same
      // wall-clock time as visiting just 1.
      const maxVisit = pages.length * PRODUCTS_TO_VISIT_PER_PAGE;
      const toVisit  = productUrls.slice(0, maxVisit);

      logger.info(`[FlipkartScraper] Visiting ${toVisit.length} product pages (concurrent batches)`);

      const collected = [];
      const seenNames = new Set();
      const VISIT_BATCH = 3;

      const isValidSellerName = (name) => {
        if (!name || name.length < 3) return false;
        if (/^\d+(\.\d+)?$/.test(name.trim())) return false; // ratings (3.9, 4.1 ...)
        if (/^(Flipkart|N\/A|Unknown|Seller|Brand|Sold by|Retailer)$/i.test(name.trim())) return false;
        const words = name.trim().split(/\s+/);
        if (words.length > 4) return false; // company names are proper nouns ≤4 words
        const lcWords = words.filter(w => /^[a-z]/.test(w));
        if (lcWords.length > 1) return false; // sentence fragment, not a name
        if (/\b(it|is|are|was|the|for|not|with|usable|running|good|best|this|that)\b/i.test(name)) return false;
        return true;
      };

      for (let i = 0; i < toVisit.length; i += VISIT_BATCH) {
        const batch = toVisit.slice(i, i + VISIT_BATCH);
        const results = await Promise.all(
          batch.map(async ({ url, pageNum }) => {
            const pg = await this.newPage();
            try {
              const info = await this._visitProductPage(pg, url);
              return { info, pageNum };
            } finally {
              await pg.close().catch(() => {});
            }
          })
        );

        for (const { info, pageNum } of results) {
          if (!isValidSellerName(info.sellerName)) continue;

          const key = info.sellerName.toLowerCase();
          if (seenNames.has(key)) {
            const ex = collected.find(c => c.sellerName.toLowerCase() === key);
            if (ex) {
              if (!ex.phone && info.phone)     ex.phone   = info.phone;
              if (!ex.email && info.email)     ex.email   = info.email;
              if (!ex.address && info.address) ex.address = info.address;
            }
            continue;
          }

          seenNames.add(key);
          collected.push({
            sellerName: info.sellerName,
            phone:      info.phone   || null,
            email:      info.email   || null,
            address:    info.address || null,
            pageNum,
            platform:   'flipkart',
            category,
          });
        }
      }

      logger.info(
        `[FlipkartScraper] Done. ${collected.length} unique sellers ` +
        `(${collected.filter(s => s.phone).length} with phone, ` +
        `${collected.filter(s => s.email).length} with email)`
      );
      return collected;

    } catch (err) {
      logger.error('[FlipkartScraper] Fatal: ' + err.message);
      return [];
    } finally {
      await this.closeBrowser();
    }
  }
}

module.exports = new FlipkartScraper();
