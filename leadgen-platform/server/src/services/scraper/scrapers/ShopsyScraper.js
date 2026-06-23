'use strict';

const BaseScraper        = require('./BaseScraper');
const EcomSessionManager = require('../session/EcomSessionManager');

let logger;
try { logger = require('../../../config/logger'); }
catch (_) { logger = console; }

const PAGE_SETS = {
  mid:  [4, 5, 6],
  last: [10, 12, 15],
  both: [4, 6, 10, 12],
};

class ShopsyScraper extends BaseScraper {
  constructor() { super('shopsy'); }

  async scrape({ category, pageTarget = 'mid' }) {
    const keyword  = category ? category.replace(/_/g, ' ').trim() : 'products';
    const pages    = PAGE_SETS[pageTarget] || PAGE_SETS.mid;
    const allItems = [];

    logger.info(`[ShopsyScraper] category="${category}" pages=${JSON.stringify(pages)}`);

    try {
      await this.launchBrowser();

      for (const pageNum of pages) {
        const url = `https://www.shopsy.in/search?q=${encodeURIComponent(keyword)}&page=${pageNum}`;
        logger.info(`[ShopsyScraper] Page ${pageNum}: ${url}`);

        let pg = null;
        try {
          pg = await this.newPage();

          await pg.setExtraHTTPHeaders({
            'Accept-Language': 'en-IN,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          });

          // Inject session cookies (user sets via /api/v1/scraper/ecom-session/shopsy)
          await EcomSessionManager.injectSession(pg, 'shopsy');

          await this.navigate(pg, url);

          await pg.waitForSelector(
            '[class*="col"], [class*="product"], [class*="ProductList"], [class*="card"], [class*="item"]',
            { timeout: 25_000 },
          ).catch(() => {
            logger.warn(`[ShopsyScraper] Selector timeout on page ${pageNum}`);
          });

          await this.randomDelay(1500, 2500);

          // ── Block detection ───────────────────────────────────────────────
          const html       = await pg.content();
          const currentUrl = pg.url();

          if (EcomSessionManager.isBlocked('shopsy', html, currentUrl)) {
            logger.warn(`[ShopsyScraper] Blocked on page ${pageNum}. ` +
              'Set session cookies at POST /api/v1/scraper/ecom-session/shopsy');
            continue;
          }

          // Dismiss overlays / popups
          await pg.evaluate(() => {
            const selectors = [
              'button[aria-label="Close"]', 'button[aria-label="close"]',
              '[class*="close"]', '[class*="CloseButton"]', '[class*="dismiss"]',
            ];
            for (const sel of selectors) {
              const btn = document.querySelector(sel);
              if (btn) { btn.click(); break; }
            }
          }).catch(() => {});

          await this.randomDelay(400, 800);

          const sellers = await pg.evaluate((catArg, pNum) => {
            const results = [];
            const seen    = new Set();

            function addSeller(name) {
              if (!name || name.length < 3 || name.length > 80) return;
              const key = name.toLowerCase().trim();
              if (seen.has(key) || /^₹|^\d|^(add|buy|free|hot|new)/i.test(key)) return;
              seen.add(key);
              results.push({ sellerName: name.trim(), category: catArg, pageNum: pNum, platform: 'shopsy' });
            }

            // Strategy 1: explicit seller/brand elements
            const sellerEls = document.querySelectorAll(
              '[class*="seller"], [class*="brand"], [class*="shop-name"], [class*="store"], [class*="shopName"]'
            );
            sellerEls.forEach((el) => {
              const t = el.textContent.trim();
              if (t.length >= 3 && !/^₹|^\d/.test(t)) addSeller(t);
            });

            // Strategy 2: product card heuristics
            if (results.length < 3) {
              const cards = document.querySelectorAll(
                '[class*="col"] > [class*="a-"], [class*="productCard"], [class*="product-card"], [class*="item-card"]'
              );
              cards.forEach((card) => {
                const leaves = card.querySelectorAll('span, p, a');
                leaves.forEach((el) => {
                  if (el.children.length > 0) return;
                  const t = el.textContent.trim();
                  if (t.length < 3 || t.length > 80) return;
                  if (/^₹|^\d|^(add|buy|free|new|hot|best)/i.test(t)) return;
                  if (/^[A-Z][a-zA-Z0-9 &'.,-]{2,40}$/.test(t)) addSeller(t);
                });
              });
            }

            // Strategy 3: regex scan
            if (results.length === 0) {
              const bodyText = document.body.innerText || '';
              const matches  = bodyText.match(/(?:Sold by|Seller|Shop|Brand)[:\s]+([A-Za-z][A-Za-z0-9 &'.,-]{2,50})/gi) || [];
              matches.forEach((m) => {
                const name = m.replace(/^(?:Sold by|Seller|Shop|Brand)[:\s]+/i, '').trim();
                addSeller(name);
              });
            }

            return results;
          }, category, pageNum);

          logger.info(`[ShopsyScraper] Page ${pageNum} → ${sellers.length} sellers`);
          allItems.push(...sellers);

        } catch (pageErr) {
          logger.warn(`[ShopsyScraper] Error on page ${pageNum}: ` + pageErr.message);
        } finally {
          if (pg) try { await pg.close(); } catch (_) {}
        }

        if (pages.indexOf(pageNum) < pages.length - 1) await this.randomDelay(2000, 3500);
      }

      const seen   = new Set();
      const unique = allItems.filter((item) => {
        const key = item.sellerName.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      logger.info(`[ShopsyScraper] Done. Total unique sellers: ${unique.length}`);
      return unique;

    } catch (err) {
      logger.error('[ShopsyScraper] Fatal: ' + err.message);
      return [];
    } finally {
      await this.closeBrowser();
    }
  }
}

module.exports = new ShopsyScraper();
