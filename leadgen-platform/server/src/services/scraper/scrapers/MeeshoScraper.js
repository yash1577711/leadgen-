'use strict';

/**
 * MeeshoScraper
 *
 * Strategy (v3 — API interception):
 *  Meesho product pages are Akamai-blocked for headless Chrome, and the
 *  products/search API does NOT expose supplier names.
 *
 *  However, Meesho catalog names often contain the brand/supplier name as the
 *  first recognisable proper noun (e.g. "Adrika Pretty Kurtis" → "Adrika",
 *  "Chitrarekha Superior Kurtis" → "Chitrarekha").
 *
 *  Approach:
 *  1. Load the search page and intercept the /api/v1/products/search response.
 *  2. Extract catalog names from the response.
 *  3. Use _extractBrand() to pull the likely brand/supplier name from the catalog name.
 *  4. Return deduplicated brand entries (no phone/email — SellerEnricher adds those).
 */

const BaseScraper        = require('./BaseScraper');
const EcomSessionManager = require('../session/EcomSessionManager');

let logger;
try { logger = require('../../../config/logger'); }
catch (_) { logger = console; }

// ── Words that are NOT brand names ──────────────────────────────────────────
// Covers marketing fluff + product-type nouns across all ECOM_CATEGORIES
// (clothing, footwear, skincare, accessories, jewellery, home, electronics).
const SKIP_WORDS = new Set([
  // People / fit
  'women', 'men', 'kids', 'girl', 'girls', 'boy', 'boys', 'unisex',
  // Marketing fluff (the single biggest source of false-positive "brands")
  'trendy', 'beautiful', 'stylish', 'traditional', 'handmade', 'handcrafted',
  'casual', 'formal', 'ethnic', 'modern', 'elegant', 'latest', 'new',
  'hot', 'best', 'super', 'premium', 'luxury', 'fancy', 'gorgeous',
  'amazing', 'fabulous', 'sensational', 'superior', 'alluring', 'graceful',
  'pretty', 'chic', 'classic', 'fashion', 'fashionable', 'comfortable', 'attractive',
  'unique', 'classy', 'relaxed', 'versatile', 'sporty', 'special', 'exclusive',
  'designer', 'design', 'party', 'wedding', 'office', 'daily', 'everyday',
  'natural', 'herbal', 'organic', 'ayurvedic', 'wireless', 'bluetooth',
  // Fabrics
  'cotton', 'rayon', 'poly', 'polyester', 'georgette', 'silk', 'crepe',
  'viscose', 'linen', 'velvet', 'chiffon', 'satin', 'nylon', 'jute',
  'cambric', 'muslin', 'wool', 'denim', 'bamboo', 'modal',
  // Clothing product nouns
  'plus', 'size', 'embroidered', 'printed', 'floral', 'block', 'ajrakh',
  'combo', 'sets', 'set', 'tops', 'tunic', 'tunics', 'kurti', 'kurtis', 'kurta',
  'saree', 'lehenga', 'suit', 'dupatta', 'salwar', 'collection', 'palazzo',
  'leggings', 'nightwear', 'jeans', 'jacket', 'dress', 'shirt', 'tshirt', 'tshirts',
  'straight', 'flared', 'regular', 'front', 'back', 'round', 'neck',
  'short', 'long', 'half', 'full', 'three', 'quarter', 'sleeves',
  'solid', 'striped', 'checked', 'abstract', 'geometric',
  // Footwear product nouns
  'shoes', 'shoe', 'sneakers', 'sneaker', 'sandals', 'sandal', 'slippers',
  'slipper', 'footwear', 'sports', 'sport', 'running', 'walking',
  // Skincare / beauty product nouns
  'skin', 'care', 'face', 'wash', 'facewash', 'cream', 'gel', 'serum', 'lotion',
  'kit', 'pack', 'oil', 'spray', 'perfume', 'deo', 'lipstick', 'makeup', 'beauty',
  'scrub', 'scrubs', 'cleanser', 'cleansers', 'toner', 'moisturizer', 'sunscreen',
  // Accessories / jewellery product nouns
  'sunglasses', 'glasses', 'watch', 'watches', 'bag', 'bags', 'backpack',
  'wallet', 'wallets', 'jewellery', 'earrings', 'earring', 'necklace', 'necklaces',
  // Home / electronics product nouns
  'bedsheet', 'bedsheets', 'curtain', 'curtains', 'mobile', 'cover', 'covers',
  'case', 'cases', 'earphone', 'earphones', 'power', 'bank',
  // Colours / sizes
  'small', 'medium', 'large', 'extra', 'blue', 'red', 'green',
  'yellow', 'pink', 'black', 'white', 'orange', 'purple', 'grey', 'gray',
  'kali', 'off', 'plain', 'wear', 'outfit', 'outfits',
  // Fit / fabric-blend / style descriptors (seen on "shirt"/clothing categories)
  'slim', 'fit', 'lycra', 'polycotton', 'polycottonpoly', 'blend', 'blended',
  'spandex', 'lurex', 'flex',
  // More marketing fluff
  'princess', 'ravishing', 'fashionista', 'partywear', 'retro', 'glamorous',
  'glamour', 'stunning', 'dazzling', 'charming', 'royal', 'vintage',
  'fashionwear', 'ethnicwear', 'westernwear',
]);

// A genuine seller brand name repeats across multiple of their own catalog
// listings (e.g. "Aadab Fabulous Men Casual Shoes", "Aadab Graceful Men
// Casual Shoes"). Random marketing adjectives that slip past SKIP_WORDS tend
// NOT to repeat as consistently in the leading position. Requiring at least
// this many occurrences across the scraped catalogs filters most remaining
// false positives without an exhaustive hand-tuned word list.
const MIN_BRAND_OCCURRENCES = 2;

const PAGE_SETS = {
  mid:  [5, 6, 7],
  last: [12, 15, 18],
  both: [5, 7, 12, 15],
  // Meesho uses cheap API interception (~5-6s/page, no product-page visits),
  // so a much wider sweep is affordable here.
  all:  [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
};

class MeeshoScraper extends BaseScraper {
  constructor() { super('meesho'); }

  // ── Extract brand/supplier name from a Meesho catalog name ─────────────────
  _extractBrand(catalogName) {
    if (!catalogName) return null;
    const words = catalogName.split(/\s+/);
    for (const word of words) {
      // Must start with uppercase, be >= 4 chars, not in skip list
      if (!/^[A-Z]/.test(word)) continue;
      const clean  = word.replace(/[^a-zA-Z]/g, '');
      const lower  = clean.toLowerCase();
      // Also check the singular form so plurals of skip-listed nouns
      // ("Collections" → "collection", "Watches" → "watch") get caught too.
      const singular = lower.replace(/s$/, '');
      if (clean.length < 4 || SKIP_WORDS.has(lower) || SKIP_WORDS.has(singular)) continue;
      return word.replace(/[^a-zA-Z0-9&'.\-]/g, '').trim();
    }
    return null;
  }

  // ── Main scrape: intercept Meesho's products/search API ─────────────────────
  async scrape({ category, pageTarget = 'last' }) {
    const keyword = category ? category.replace(/_/g, ' ').trim() : 'products';
    const pages   = PAGE_SETS[pageTarget] || PAGE_SETS.last;

    logger.info(`[MeeshoScraper] Start: category="${category}" pages=${JSON.stringify(pages)} (API intercept mode)`);

    const apiResults = [];        // raw catalog objects from API
    // candidate brand (lowercase) → { count, display, sampleCatalogName }
    const candidates = new Map();

    try {
      await this.launchBrowser();

      for (const pageNum of pages) {
        const url = `https://www.meesho.com/search?q=${encodeURIComponent(keyword)}&page=${pageNum}`;
        logger.info(`[MeeshoScraper] Search page ${pageNum}: ${url}`);

        let pg = null;
        try {
          pg = await this.newPage();
          await pg.setExtraHTTPHeaders({
            'Accept-Language': 'en-IN,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          });

          // Capture products/search API response
          let capturedBody = null;
          pg.on('response', async (resp) => {
            if (resp.url().includes('/api/v1/products/search') && resp.status() === 200) {
              try { capturedBody = await resp.text(); } catch (_) {}
            }
          });

          await EcomSessionManager.injectSession(pg, 'meesho');
          await pg.goto(url, { waitUntil: 'networkidle2', timeout: 35000 }).catch(() => {});
          await this.randomDelay(2000, 3500);

          if (capturedBody) {
            try {
              const apiData = JSON.parse(capturedBody);
              const catalogs = apiData.catalogs || [];
              logger.info(`[MeeshoScraper] Page ${pageNum} → ${catalogs.length} catalogs from API`);
              apiResults.push(...catalogs);

              for (const catalog of catalogs) {
                const brand = this._extractBrand(catalog.name);
                if (!brand) continue;
                const key = brand.toLowerCase();
                const existing = candidates.get(key);
                if (existing) {
                  existing.count += 1;
                } else {
                  candidates.set(key, { count: 1, display: brand, sampleCatalogName: catalog.name });
                }
              }
            } catch (e) {
              logger.warn(`[MeeshoScraper] Failed to parse API response: ${e.message}`);
            }
          } else {
            logger.warn(`[MeeshoScraper] Page ${pageNum}: API response not captured`);
          }

        } catch (e) {
          logger.warn(`[MeeshoScraper] Page ${pageNum} error: ${e.message}`);
        } finally {
          if (pg) try { await pg.close(); } catch (_) {}
        }

        await this.randomDelay(2000, 3500);
      }

    } catch (err) {
      logger.error('[MeeshoScraper] Fatal: ' + err.message);
    } finally {
      await this.closeBrowser();
    }

    // Only keep candidates that repeated across multiple catalogs — a real
    // seller brand recurs in their own listings; one-off marketing words
    // that slipped past SKIP_WORDS mostly don't.
    const rejected = [];
    const collected = [];
    for (const [, c] of candidates) {
      if (c.count >= MIN_BRAND_OCCURRENCES) {
        collected.push({
          sellerName: c.display,
          catalogName: c.sampleCatalogName,
          occurrences: c.count,
          category,
          platform: 'meesho',
          phone: null,
          email: null,
          address: null,
        });
      } else {
        rejected.push(c.display);
      }
    }

    logger.info(
      `[MeeshoScraper] Done. ${collected.length} unique brands extracted ` +
      `from ${apiResults.length} catalogs across ${pages.length} pages ` +
      `(${rejected.length} one-off candidates rejected)`
    );
    if (collected.length > 0) {
      logger.info('[MeeshoScraper] Brands: ' + collected.map(b => `${b.sellerName}(x${b.occurrences})`).join(', '));
    }
    if (rejected.length > 0) {
      logger.debug('[MeeshoScraper] Rejected (single occurrence): ' + rejected.join(', '));
    }

    return collected;
  }
}

module.exports = new MeeshoScraper();
