'use strict';

const BaseScraper         = require('./BaseScraper');
const EcomSessionManager  = require('../session/EcomSessionManager');

let logger;
try { logger = require('../../../config/logger'); }
catch (_) { logger = console; }

const PAGE_SETS = {
  early: [1, 2, 3, 4, 5, 6], // pages 1-7 are safe on Amazon; 8+ frequently blocked
  mid:   [5, 6, 7, 8],
  last:  [12, 14, 16, 18],
  both:  [5, 7, 12, 15],
  all:   [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
};

// Max product detail pages to visit per search page (slower but richer data)
const MAX_PRODUCTS_PER_PAGE = 4;

class AmazonScraper extends BaseScraper {
  constructor() { super('amazon'); }

  // ── Visit seller profile page: /sp?seller=<id> ──────────────────────────────
  async _visitSellerProfile(pg, sellerId) {
    const url = `https://www.amazon.in/sp?seller=${sellerId}&marketplace=A21TJRUUN4KGV`;
    try {
      await EcomSessionManager.injectSession(pg, 'amazon');
      await this.navigate(pg, url);
      await this.randomDelay(1200, 2000);

      const info = await pg.evaluate(() => {
        const result = { businessName: null, address: null, gstin: null, phone: null, email: null };

        const allText = document.body.innerText || '';

        // Business name — typically in <h1> or the seller info table
        const h1 = document.querySelector('h1');
        if (h1) result.businessName = h1.textContent.trim();

        // Detailed seller info section
        const infoSection = document.querySelector('#seller-info, .a-section.a-spacing-none');
        const infoText    = infoSection ? infoSection.innerText : allText;

        // Address patterns (Amazon India shows address in seller profile)
        const addrM = infoText.match(/(?:Business Address|Registered Address|Address)[:\s]+([^\n]+(?:\n[^\n]+){0,3})/i);
        if (addrM) result.address = addrM[1].replace(/\s+/g, ' ').trim();

        // GSTIN
        const gstinM = infoText.match(/(?:GSTIN|GST)[:\s]+([0-9A-Z]{15})/i);
        if (gstinM) result.gstin = gstinM[1];

        // Phone in text
        const phoneM = infoText.replace(/[\s\-().]/g, '').match(/[6-9]\d{9}/);
        if (phoneM) result.phone = phoneM[0];

        // Email
        const emailM = infoText.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
        if (emailM) result.email = emailM[0].toLowerCase();

        return result;
      });

      logger.debug(`[AmazonScraper] Seller ${sellerId}: ${JSON.stringify(info)}`);
      return info;
    } catch (e) {
      logger.warn(`[AmazonScraper] Seller profile failed (${sellerId}): ` + e.message);
      return {};
    }
  }

  // ── Visit product detail page to find real "Sold by" seller ─────────────────
  async _visitProductPage(pg, productUrl) {
    try {
      await EcomSessionManager.injectSession(pg, 'amazon');
      await this.navigate(pg, productUrl);
      await this.randomDelay(1000, 1800);

      const result = await pg.evaluate(() => {
        const sold = {
          sellerName: null,
          sellerId:   null,
          brand:      null,
          phone:      null,
          email:      null,
        };

        // "Sold by" link — most reliable
        const soldByLinks = [
          ...document.querySelectorAll('a[href*="/sp?seller="], a[href*="seller="]'),
        ];
        for (const a of soldByLinks) {
          const name = a.textContent.trim();
          if (name.length < 3 || /amazon|fulfilled/i.test(name)) continue;
          sold.sellerName = name;
          const m = (a.getAttribute('href') || '').match(/seller=([A-Z0-9]+)/i);
          if (m) sold.sellerId = m[1];
          break;
        }

        // Brand in product detail bullets
        const bylineEl = document.querySelector('#bylineInfo, .po-brand .po-break-word, #brand');
        if (bylineEl) sold.brand = bylineEl.textContent.replace(/^(Brand|by|Visit the)\s*/i, '').replace(/\s+Store$/i, '').trim();

        // Fallback sold-by text
        if (!sold.sellerName) {
          const pageText = document.body.innerText || '';
          const soldM    = pageText.match(/(?:Sold by|Ships from and sold by)[:\s]+([A-Za-z0-9 &'.,-]{3,60})(?:\n|\.)/i);
          if (soldM) sold.sellerName = soldM[1].trim();
        }

        return sold;
      });

      return result;
    } catch (e) {
      logger.warn('[AmazonScraper] Product page error: ' + e.message);
      return {};
    }
  }

  // ── Main scrape ──────────────────────────────────────────────────────────────
  async scrape({ category, pageTarget = 'last' }) {
    const keyword = category ? category.replace(/_/g, ' ').trim() : 'products';
    const pages   = PAGE_SETS[pageTarget] || PAGE_SETS.last;
    const collected = [];   // [{ sellerName, sellerId, brand, productUrl, pageNum, platform }]

    logger.info(`[AmazonScraper] Start: category="${category}" pages=${JSON.stringify(pages)}`);

    try {
      await this.launchBrowser();

      // ── Ensure cookies are injected ────────────────────────────────────────
      const hasSession = await EcomSessionManager.hasSession('amazon');
      if (!hasSession) {
        logger.warn('[AmazonScraper] No Amazon session — CAPTCHA risk is very high');
      }

      // ── PASS 1: Search result pages ────────────────────────────────────────
      let consecutiveZeros = 0;
      for (const pageNum of pages) {
        const url = `https://www.amazon.in/s?k=${encodeURIComponent(keyword)}&page=${pageNum}`;
        logger.info(`[AmazonScraper] Search page ${pageNum}`);

        let pg = null;
        try {
          pg = await this.newPage();
          await pg.setExtraHTTPHeaders({
            'Accept-Language': 'en-IN,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          });
          await EcomSessionManager.injectSession(pg, 'amazon');
          await this.navigate(pg, url);
          await pg.waitForSelector('[data-component-type="s-search-result"], .s-result-item', { timeout: 20_000 }).catch(() => {});
          await this.randomDelay(1500, 2500);

          const html = await pg.content();
          const cur  = pg.url();

          if (EcomSessionManager.isBlocked('amazon', html, cur)) {
            logger.warn(`[AmazonScraper] CAPTCHA/block on page ${pageNum} — retrying after re-login`);
            const ok2 = await EcomSessionManager.loginAmazon(pg);
            if (ok2) {
              await EcomSessionManager.injectSession(pg, 'amazon');
              await this.navigate(pg, url);
              await this.randomDelay(2000, 3000);
              const html2 = await pg.content();
              if (EcomSessionManager.isBlocked('amazon', html2, pg.url())) {
                logger.warn('[AmazonScraper] Still blocked — skipping page ' + pageNum);
                continue;
              }
            } else {
              logger.warn('[AmazonScraper] Re-login failed — skipping page ' + pageNum);
              continue;
            }
          }

          // Extract seller names + product URLs from search results
          const cards = await pg.evaluate((catArg, pNum) => {
            const results = [];
            const seen    = new Set();

            document.querySelectorAll('[data-component-type="s-search-result"]').forEach((card) => {
              try {
                let sellerName = null;
                let sellerId   = null;
                let productUrl = null;
                let brand      = null;

                // Product link (ASIN-based)
                const productLink = card.querySelector('h2 a, a.a-link-normal[href*="/dp/"]');
                if (productLink) {
                  const href = productLink.getAttribute('href') || '';
                  productUrl = href.startsWith('http') ? href : 'https://www.amazon.in' + href;
                }

                // "Sold by" seller with link to profile
                const soldByLinks = card.querySelectorAll('a[href*="/sp?seller="], a[href*="seller="]');
                for (const a of soldByLinks) {
                  const name = a.textContent.trim();
                  if (name.length < 3 || /amazon|fulfilled/i.test(name)) continue;
                  sellerName = name;
                  const m = (a.getAttribute('href') || '').match(/seller=([A-Z0-9]+)/i);
                  if (m) sellerId = m[1];
                  break;
                }

                // Brand from .a-size-base-plus or store links
                if (!sellerName) {
                  const brandEl = card.querySelector('.a-size-base-plus, a[href*="/stores/"]');
                  if (brandEl) brand = brandEl.textContent.trim();

                  const byM = (card.innerText || '').match(/(?:Sold by|by)\s+([A-Za-z0-9 &'.,-]{3,60})/i);
                  if (byM) sellerName = byM[1].trim();
                }

                const name = sellerName || brand;
                if (!name || name.length < 3) return;
                const key = name.toLowerCase();
                if (seen.has(key)) return;
                seen.add(key);

                results.push({ sellerName: name, sellerId, brand, productUrl, pageNum: pNum, platform: 'amazon', category: catArg });
              } catch (_) {}
            });

            return results;
          }, category, pageNum);

          logger.info(`[AmazonScraper] Search page ${pageNum} → ${cards.length} sellers found`);
          collected.push(...cards);
          if (cards.length === 0) {
            consecutiveZeros++;
            if (consecutiveZeros >= 3) {
              logger.info(`[AmazonScraper] 3 consecutive empty pages — stopping early (rate-limited)`);
              break;
            }
          } else {
            consecutiveZeros = 0;
          }

          // Refresh cookies after successful page load
          const freshCookies = await pg.cookies();
          if (freshCookies.length > 0) await EcomSessionManager.saveSession('amazon', freshCookies);

        } catch (e) {
          logger.warn(`[AmazonScraper] Search page ${pageNum} error: ` + e.message);
        } finally {
          if (pg) try { await pg.close(); } catch (_) {}
        }

        await this.randomDelay(2000, 4000);
      }

      // ── PASS 2: Enrich via product pages + seller profile pages ───────────
      // Only visit product pages for sellers that are missing sellerId (can't get profile otherwise)
      const missingProfileSellers = collected.filter(s => !s.sellerId && s.productUrl);
      const toVisit = missingProfileSellers.slice(0, pages.length * MAX_PRODUCTS_PER_PAGE);

      if (toVisit.length > 0) {
        logger.info(`[AmazonScraper] Visiting ${toVisit.length} product pages to find seller IDs`);
        let pg2 = null;
        try {
          pg2 = await this.newPage();
          for (const seller of toVisit) {
            try {
              const info = await this._visitProductPage(pg2, seller.productUrl);
              if (info.sellerId) seller.sellerId = info.sellerId;
              if (info.sellerName && info.sellerName.length > (seller.sellerName || '').length) {
                seller.sellerName = info.sellerName;
              }
              if (info.brand && !seller.brand) seller.brand = info.brand;
              await this.randomDelay(1000, 2000);
            } catch (_) {}
          }
        } finally {
          if (pg2) try { await pg2.close(); } catch (_) {}
        }
      }

      // ── PASS 3: Visit Amazon seller profile pages ────────────────────────
      const withSellerId = collected.filter(s => s.sellerId);
      const uniqueSellerIds = [...new Set(withSellerId.map(s => s.sellerId))];
      const profileMap = {};

      if (uniqueSellerIds.length > 0) {
        logger.info(`[AmazonScraper] Visiting ${uniqueSellerIds.length} seller profile pages`);
        let pg3 = null;
        try {
          pg3 = await this.newPage();
          for (const sid of uniqueSellerIds.slice(0, 25)) { // cap at 25 profiles
            const profile = await this._visitSellerProfile(pg3, sid);
            profileMap[sid] = profile;
            await this.randomDelay(1500, 2500);
          }
        } finally {
          if (pg3) try { await pg3.close(); } catch (_) {}
        }
      }

      // ── Merge profile data back into collected sellers ─────────────────────
      for (const seller of collected) {
        if (seller.sellerId && profileMap[seller.sellerId]) {
          const p = profileMap[seller.sellerId];
          if (p.businessName) seller.sellerName = p.businessName;
          if (p.phone)        seller.phone       = p.phone;
          if (p.email)        seller.email       = p.email;
          if (p.address)      seller.address     = p.address;
          if (p.gstin)        seller.gstin       = p.gstin;
        }
      }

      // Deduplicate by sellerName
      const seen   = new Set();
      const unique = collected.filter((item) => {
        const key = (item.sellerName || '').toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      logger.info(`[AmazonScraper] Done. ${unique.length} unique sellers (${unique.filter(s => s.phone).length} with phone, ${unique.filter(s => s.email).length} with email)`);
      return unique;

    } catch (err) {
      logger.error('[AmazonScraper] Fatal: ' + err.message);
      return [];
    } finally {
      await this.closeBrowser();
    }
  }
}

module.exports = new AmazonScraper();
