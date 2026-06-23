'use strict';

/**
 * ScraperOrchestrator
 *
 * Drives the full daily scrape pipeline:
 *  1. Fetches a query-rotation plan from ScrapedQuery (source x city x category x page
 *     combos that have not been scraped today).
 *  2. Runs all scrapers in parallel via Promise.allSettled.
 *  3. Deduplicates each raw lead batch through DedupService.checkPhone().
 *  4. Persists only net-new leads to MongoDB and registers them in the SeenLead registry.
 *  5. Emits Socket.io progress events every SCRAPER_BATCH_SIZE leads.
 *  6. Keeps looping until SCRAPER_DAILY_TARGET net-new leads are saved.
 *  7. Rotates to the next query batch when the current combos are exhausted.
 *  8. Finalises the ScraperJob document with cumulative stats.
 *  9. Enqueues all today new leads into the outreach pipeline.
 */

const fs = require('fs');
const dayjs = require('dayjs');
const Lead = require('../../models/Lead.model');
const ScrapedQuery = require('../../models/ScrapedQuery.model');
const ScraperJob = require('../../models/ScraperJob.model');
const logger = require('../../config/logger');
const env = require('../../config/env');
const { SOURCES, TARGET_CITIES, CATEGORIES } = require('../../utils/constants');

// Kill every Chrome/Chromium process visible in /proc. Called after each
// category so renderer/GPU child processes (which survive a parent SIGKILL)
// cannot accumulate across hundreds of category iterations.
function killAllChrome() {
  try {
    const pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d));
    let killed = 0;
    for (const pid of pids) {
      try {
        const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (cmdline.includes('chrom')) {
          process.kill(parseInt(pid, 10), 'SIGKILL');
          killed++;
        }
      } catch (_) {}
    }
    if (killed > 0) logger.debug(`[ScraperOrchestrator] Killed ${killed} Chrome processes after category`);
  } catch (_) {}
}

// Socket.io accessor — uses global.io set by app.js (avoids circular-require)
// The static setIO() method is kept for backwards compat but not required.
let _io = null;

// Lazy getters to avoid circular-require at module load time
function getDedupService() {
  return require('../dedup/DedupService'); // eslint-disable-line global-require
}

function getOutreachOrchestrator() {
  return require('../outreach/OutreachOrchestrator'); // eslint-disable-line global-require
}

// Per-source scraper registry — all enabled; the orchestrator filters by job.sources
const SCRAPER_MAP = {
  google_maps:  () => require('./scrapers/GoogleMapsScraper'),  // eslint-disable-line global-require
  justdial:     () => require('./scrapers/JustDialScraper'),    // eslint-disable-line global-require
  sulekha:      () => require('./scrapers/SulekhaScraper'),     // eslint-disable-line global-require
  indiamart:    () => require('./scrapers/IndiamartScraper'),   // eslint-disable-line global-require
  tradeindia:   () => require('./scrapers/TradeindiaScraper'),  // eslint-disable-line global-require
  linkedin:     () => require('./scrapers/LinkedInScraper'),    // eslint-disable-line global-require
};

// E-commerce scraper registry (separate pipeline — targets low-ranking sellers)
const ECOMMERCE_SCRAPER_MAP = {
  amazon:   () => require('./scrapers/AmazonScraper'),   // eslint-disable-line global-require
  flipkart: () => require('./scrapers/FlipkartScraper'), // eslint-disable-line global-require
  meesho:   () => require('./scrapers/MeeshoScraper'),   // eslint-disable-line global-require
  shopsy:   () => require('./scrapers/ShopsyScraper'),   // eslint-disable-line global-require
};

// 1,000 search keywords across 100 product categories (10 variants each).
// Keyword variants (brands / manufacturers / D2C brand / etc.) surface
// different seller types per search and dramatically reduce duplicate-phone
// collisions across runs compared to single generic terms.
const ECOM_CATEGORIES = [
  // ── Wall Art ──────────────────────────────────────────────────────────────
  'wall art brands','wall art manufacturers','wall art suppliers',
  'wall art wholesalers','wall art exporters','wall art ecommerce store',
  'best wall art company','wall art online store','wall art private label','wall art D2C brand',

  // ── Canvas Painting ───────────────────────────────────────────────────────
  'canvas painting brands','canvas painting manufacturers','canvas painting suppliers',
  'canvas painting wholesalers','canvas painting exporters','canvas painting ecommerce store',
  'best canvas painting company','canvas painting online store','canvas painting private label','canvas painting D2C brand',

  // ── Photo Frames ──────────────────────────────────────────────────────────
  'photo frames brands','photo frames manufacturers','photo frames suppliers',
  'photo frames wholesalers','photo frames exporters','photo frames ecommerce store',
  'best photo frames company','photo frames online store','photo frames private label','photo frames D2C brand',

  // ── Clocks ────────────────────────────────────────────────────────────────
  'clocks brands','clocks manufacturers','clocks suppliers',
  'clocks wholesalers','clocks exporters','clocks ecommerce store',
  'best clocks company','clocks online store','clocks private label','clocks D2C brand',

  // ── Decorative Mirrors ────────────────────────────────────────────────────
  'decorative mirrors brands','decorative mirrors manufacturers','decorative mirrors suppliers',
  'decorative mirrors wholesalers','decorative mirrors exporters','decorative mirrors ecommerce store',
  'best decorative mirrors company','decorative mirrors online store','decorative mirrors private label','decorative mirrors D2C brand',

  // ── Candle Holders ────────────────────────────────────────────────────────
  'candle holders brands','candle holders manufacturers','candle holders suppliers',
  'candle holders wholesalers','candle holders exporters','candle holders ecommerce store',
  'best candle holders company','candle holders online store','candle holders private label','candle holders D2C brand',

  // ── Aroma Diffusers ───────────────────────────────────────────────────────
  'aroma diffusers brands','aroma diffusers manufacturers','aroma diffusers suppliers',
  'aroma diffusers wholesalers','aroma diffusers exporters','aroma diffusers ecommerce store',
  'best aroma diffusers company','aroma diffusers online store','aroma diffusers private label','aroma diffusers D2C brand',

  // ── Planters ──────────────────────────────────────────────────────────────
  'planters brands','planters manufacturers','planters suppliers',
  'planters wholesalers','planters exporters','planters ecommerce store',
  'best planters company','planters online store','planters private label','planters D2C brand',

  // ── Vases ─────────────────────────────────────────────────────────────────
  'vases brands','vases manufacturers','vases suppliers',
  'vases wholesalers','vases exporters','vases ecommerce store',
  'best vases company','vases online store','vases private label','vases D2C brand',

  // ── Desk Organizers ───────────────────────────────────────────────────────
  'desk organizers brands','desk organizers manufacturers','desk organizers suppliers',
  'desk organizers wholesalers','desk organizers exporters','desk organizers ecommerce store',
  'best desk organizers company','desk organizers online store','desk organizers private label','desk organizers D2C brand',

  // ── Storage Baskets ───────────────────────────────────────────────────────
  'storage baskets brands','storage baskets manufacturers','storage baskets suppliers',
  'storage baskets wholesalers','storage baskets exporters','storage baskets ecommerce store',
  'best storage baskets company','storage baskets online store','storage baskets private label','storage baskets D2C brand',

  // ── Shoe Racks ────────────────────────────────────────────────────────────
  'shoe racks brands','shoe racks manufacturers','shoe racks suppliers',
  'shoe racks wholesalers','shoe racks exporters','shoe racks ecommerce store',
  'best shoe racks company','shoe racks online store','shoe racks private label','shoe racks D2C brand',

  // ── Bean Bags ─────────────────────────────────────────────────────────────
  'bean bags brands','bean bags manufacturers','bean bags suppliers',
  'bean bags wholesalers','bean bags exporters','bean bags ecommerce store',
  'best bean bags company','bean bags online store','bean bags private label','bean bags D2C brand',

  // ── Rugs ──────────────────────────────────────────────────────────────────
  'rugs brands','rugs manufacturers','rugs suppliers',
  'rugs wholesalers','rugs exporters','rugs ecommerce store',
  'best rugs company','rugs online store','rugs private label','rugs D2C brand',

  // ── Dinner Sets ───────────────────────────────────────────────────────────
  'dinner sets brands','dinner sets manufacturers','dinner sets suppliers',
  'dinner sets wholesalers','dinner sets exporters','dinner sets ecommerce store',
  'best dinner sets company','dinner sets online store','dinner sets private label','dinner sets D2C brand',

  // ── Cutlery Sets ──────────────────────────────────────────────────────────
  'cutlery sets brands','cutlery sets manufacturers','cutlery sets suppliers',
  'cutlery sets wholesalers','cutlery sets exporters','cutlery sets ecommerce store',
  'best cutlery sets company','cutlery sets online store','cutlery sets private label','cutlery sets D2C brand',

  // ── Kitchen Organizers ────────────────────────────────────────────────────
  'kitchen organizers brands','kitchen organizers manufacturers','kitchen organizers suppliers',
  'kitchen organizers wholesalers','kitchen organizers exporters','kitchen organizers ecommerce store',
  'best kitchen organizers company','kitchen organizers online store','kitchen organizers private label','kitchen organizers D2C brand',

  // ── Lunch Boxes ───────────────────────────────────────────────────────────
  'lunch boxes brands','lunch boxes manufacturers','lunch boxes suppliers',
  'lunch boxes wholesalers','lunch boxes exporters','lunch boxes ecommerce store',
  'best lunch boxes company','lunch boxes online store','lunch boxes private label','lunch boxes D2C brand',

  // ── Water Bottles ─────────────────────────────────────────────────────────
  'water bottles brands','water bottles manufacturers','water bottles suppliers',
  'water bottles wholesalers','water bottles exporters','water bottles ecommerce store',
  'best water bottles company','water bottles online store','water bottles private label','water bottles D2C brand',

  // ── Flasks ────────────────────────────────────────────────────────────────
  'flasks brands','flasks manufacturers','flasks suppliers',
  'flasks wholesalers','flasks exporters','flasks ecommerce store',
  'best flasks company','flasks online store','flasks private label','flasks D2C brand',

  // ── Grooming Kits ─────────────────────────────────────────────────────────
  'grooming kits brands','grooming kits manufacturers','grooming kits suppliers',
  'grooming kits wholesalers','grooming kits exporters','grooming kits ecommerce store',
  'best grooming kits company','grooming kits online store','grooming kits private label','grooming kits D2C brand',

  // ── Nail Care ─────────────────────────────────────────────────────────────
  'nail care brands','nail care manufacturers','nail care suppliers',
  'nail care wholesalers','nail care exporters','nail care ecommerce store',
  'best nail care company','nail care online store','nail care private label','nail care D2C brand',

  // ── Shaving Kits ──────────────────────────────────────────────────────────
  'shaving kits brands','shaving kits manufacturers','shaving kits suppliers',
  'shaving kits wholesalers','shaving kits exporters','shaving kits ecommerce store',
  'best shaving kits company','shaving kits online store','shaving kits private label','shaving kits D2C brand',

  // ── Trimmers ──────────────────────────────────────────────────────────────
  'trimmers brands','trimmers manufacturers','trimmers suppliers',
  'trimmers wholesalers','trimmers exporters','trimmers ecommerce store',
  'best trimmers company','trimmers online store','trimmers private label','trimmers D2C brand',

  // ── Bath Salts ────────────────────────────────────────────────────────────
  'bath salts brands','bath salts manufacturers','bath salts suppliers',
  'bath salts wholesalers','bath salts exporters','bath salts ecommerce store',
  'best bath salts company','bath salts online store','bath salts private label','bath salts D2C brand',

  // ── Body Lotion ───────────────────────────────────────────────────────────
  'body lotion brands','body lotion manufacturers','body lotion suppliers',
  'body lotion wholesalers','body lotion exporters','body lotion ecommerce store',
  'best body lotion company','body lotion online store','body lotion private label','body lotion D2C brand',

  // ── Hand Cream ────────────────────────────────────────────────────────────
  'hand cream brands','hand cream manufacturers','hand cream suppliers',
  'hand cream wholesalers','hand cream exporters','hand cream ecommerce store',
  'best hand cream company','hand cream online store','hand cream private label','hand cream D2C brand',

  // ── Deodorants ────────────────────────────────────────────────────────────
  'deodorants brands','deodorants manufacturers','deodorants suppliers',
  'deodorants wholesalers','deodorants exporters','deodorants ecommerce store',
  'best deodorants company','deodorants online store','deodorants private label','deodorants D2C brand',

  // ── Essential Oils ────────────────────────────────────────────────────────
  'essential oils brands','essential oils manufacturers','essential oils suppliers',
  'essential oils wholesalers','essential oils exporters','essential oils ecommerce store',
  'best essential oils company','essential oils online store','essential oils private label','essential oils D2C brand',

  // ── Massage Oils ──────────────────────────────────────────────────────────
  'massage oils brands','massage oils manufacturers','massage oils suppliers',
  'massage oils wholesalers','massage oils exporters','massage oils ecommerce store',
  'best massage oils company','massage oils online store','massage oils private label','massage oils D2C brand',

  // ── Immunity Boosters ─────────────────────────────────────────────────────
  'immunity boosters brands','immunity boosters manufacturers','immunity boosters suppliers',
  'immunity boosters wholesalers','immunity boosters exporters','immunity boosters ecommerce store',
  'best immunity boosters company','immunity boosters online store','immunity boosters private label','immunity boosters D2C brand',

  // ── Herbal Tea ────────────────────────────────────────────────────────────
  'herbal tea brands','herbal tea manufacturers','herbal tea suppliers',
  'herbal tea wholesalers','herbal tea exporters','herbal tea ecommerce store',
  'best herbal tea company','herbal tea online store','herbal tea private label','herbal tea D2C brand',

  // ── Sleep Supplements ─────────────────────────────────────────────────────
  'sleep supplements brands','sleep supplements manufacturers','sleep supplements suppliers',
  'sleep supplements wholesalers','sleep supplements exporters','sleep supplements ecommerce store',
  'best sleep supplements company','sleep supplements online store','sleep supplements private label','sleep supplements D2C brand',

  // ── Collagen Supplements ──────────────────────────────────────────────────
  'collagen supplements brands','collagen supplements manufacturers','collagen supplements suppliers',
  'collagen supplements wholesalers','collagen supplements exporters','collagen supplements ecommerce store',
  'best collagen supplements company','collagen supplements online store','collagen supplements private label','collagen supplements D2C brand',

  // ── Probiotics ────────────────────────────────────────────────────────────
  'probiotics brands','probiotics manufacturers','probiotics suppliers',
  'probiotics wholesalers','probiotics exporters','probiotics ecommerce store',
  'best probiotics company','probiotics online store','probiotics private label','probiotics D2C brand',

  // ── Fitness Supplements ───────────────────────────────────────────────────
  'fitness supplements brands','fitness supplements manufacturers','fitness supplements suppliers',
  'fitness supplements wholesalers','fitness supplements exporters','fitness supplements ecommerce store',
  'best fitness supplements company','fitness supplements online store','fitness supplements private label','fitness supplements D2C brand',

  // ── Energy Drinks ─────────────────────────────────────────────────────────
  'energy drinks brands','energy drinks manufacturers','energy drinks suppliers',
  'energy drinks wholesalers','energy drinks exporters','energy drinks ecommerce store',
  'best energy drinks company','energy drinks online store','energy drinks private label','energy drinks D2C brand',

  // ── Meal Replacement ──────────────────────────────────────────────────────
  'meal replacement brands','meal replacement manufacturers','meal replacement suppliers',
  'meal replacement wholesalers','meal replacement exporters','meal replacement ecommerce store',
  'best meal replacement company','meal replacement online store','meal replacement private label','meal replacement D2C brand',

  // ── Wellness Kits ─────────────────────────────────────────────────────────
  'wellness kits brands','wellness kits manufacturers','wellness kits suppliers',
  'wellness kits wholesalers','wellness kits exporters','wellness kits ecommerce store',
  'best wellness kits company','wellness kits online store','wellness kits private label','wellness kits D2C brand',

  // ── Joint Support ─────────────────────────────────────────────────────────
  'joint support brands','joint support manufacturers','joint support suppliers',
  'joint support wholesalers','joint support exporters','joint support ecommerce store',
  'best joint support company','joint support online store','joint support private label','joint support D2C brand',

  // ── Caps ──────────────────────────────────────────────────────────────────
  'caps brands','caps manufacturers','caps suppliers',
  'caps wholesalers','caps exporters','caps ecommerce store',
  'best caps company','caps online store','caps private label','caps D2C brand',

  // ── Hats ──────────────────────────────────────────────────────────────────
  'hats brands','hats manufacturers','hats suppliers',
  'hats wholesalers','hats exporters','hats ecommerce store',
  'best hats company','hats online store','hats private label','hats D2C brand',

  // ── Scarves ───────────────────────────────────────────────────────────────
  'scarves brands','scarves manufacturers','scarves suppliers',
  'scarves wholesalers','scarves exporters','scarves ecommerce store',
  'best scarves company','scarves online store','scarves private label','scarves D2C brand',

  // ── Hair Accessories ──────────────────────────────────────────────────────
  'hair accessories brands','hair accessories manufacturers','hair accessories suppliers',
  'hair accessories wholesalers','hair accessories exporters','hair accessories ecommerce store',
  'best hair accessories company','hair accessories online store','hair accessories private label','hair accessories D2C brand',

  // ── Cufflinks ─────────────────────────────────────────────────────────────
  'cufflinks brands','cufflinks manufacturers','cufflinks suppliers',
  'cufflinks wholesalers','cufflinks exporters','cufflinks ecommerce store',
  'best cufflinks company','cufflinks online store','cufflinks private label','cufflinks D2C brand',

  // ── Bracelets ─────────────────────────────────────────────────────────────
  'bracelets brands','bracelets manufacturers','bracelets suppliers',
  'bracelets wholesalers','bracelets exporters','bracelets ecommerce store',
  'best bracelets company','bracelets online store','bracelets private label','bracelets D2C brand',

  // ── Rings ─────────────────────────────────────────────────────────────────
  'rings brands','rings manufacturers','rings suppliers',
  'rings wholesalers','rings exporters','rings ecommerce store',
  'best rings company','rings online store','rings private label','rings D2C brand',

  // ── Travel Bags ───────────────────────────────────────────────────────────
  'travel bags brands','travel bags manufacturers','travel bags suppliers',
  'travel bags wholesalers','travel bags exporters','travel bags ecommerce store',
  'best travel bags company','travel bags online store','travel bags private label','travel bags D2C brand',

  // ── Tote Bags ─────────────────────────────────────────────────────────────
  'tote bags brands','tote bags manufacturers','tote bags suppliers',
  'tote bags wholesalers','tote bags exporters','tote bags ecommerce store',
  'best tote bags company','tote bags online store','tote bags private label','tote bags D2C brand',

  // ── Laptop Bags ───────────────────────────────────────────────────────────
  'laptop bags brands','laptop bags manufacturers','laptop bags suppliers',
  'laptop bags wholesalers','laptop bags exporters','laptop bags ecommerce store',
  'best laptop bags company','laptop bags online store','laptop bags private label','laptop bags D2C brand',

  // ── Educational Toys ──────────────────────────────────────────────────────
  'educational toys brands','educational toys manufacturers','educational toys suppliers',
  'educational toys wholesalers','educational toys exporters','educational toys ecommerce store',
  'best educational toys company','educational toys online store','educational toys private label','educational toys D2C brand',

  // ── Wooden Toys ───────────────────────────────────────────────────────────
  'wooden toys brands','wooden toys manufacturers','wooden toys suppliers',
  'wooden toys wholesalers','wooden toys exporters','wooden toys ecommerce store',
  'best wooden toys company','wooden toys online store','wooden toys private label','wooden toys D2C brand',

  // ── Puzzles ───────────────────────────────────────────────────────────────
  'puzzles brands','puzzles manufacturers','puzzles suppliers',
  'puzzles wholesalers','puzzles exporters','puzzles ecommerce store',
  'best puzzles company','puzzles online store','puzzles private label','puzzles D2C brand',

  // ── Board Games ───────────────────────────────────────────────────────────
  'board games brands','board games manufacturers','board games suppliers',
  'board games wholesalers','board games exporters','board games ecommerce store',
  'best board games company','board games online store','board games private label','board games D2C brand',

  // ── STEM Toys ─────────────────────────────────────────────────────────────
  'STEM toys brands','STEM toys manufacturers','STEM toys suppliers',
  'STEM toys wholesalers','STEM toys exporters','STEM toys ecommerce store',
  'best STEM toys company','STEM toys online store','STEM toys private label','STEM toys D2C brand',

  // ── School Bags ───────────────────────────────────────────────────────────
  'school bags brands','school bags manufacturers','school bags suppliers',
  'school bags wholesalers','school bags exporters','school bags ecommerce store',
  'best school bags company','school bags online store','school bags private label','school bags D2C brand',

  // ── Stationery Kits ───────────────────────────────────────────────────────
  'stationery kits brands','stationery kits manufacturers','stationery kits suppliers',
  'stationery kits wholesalers','stationery kits exporters','stationery kits ecommerce store',
  'best stationery kits company','stationery kits online store','stationery kits private label','stationery kits D2C brand',

  // ── Activity Books ────────────────────────────────────────────────────────
  'activity books brands','activity books manufacturers','activity books suppliers',
  'activity books wholesalers','activity books exporters','activity books ecommerce store',
  'best activity books company','activity books online store','activity books private label','activity books D2C brand',

  // ── Learning Kits ─────────────────────────────────────────────────────────
  'learning kits brands','learning kits manufacturers','learning kits suppliers',
  'learning kits wholesalers','learning kits exporters','learning kits ecommerce store',
  'best learning kits company','learning kits online store','learning kits private label','learning kits D2C brand',

  // ── Nursery Decor ─────────────────────────────────────────────────────────
  'nursery decor brands','nursery decor manufacturers','nursery decor suppliers',
  'nursery decor wholesalers','nursery decor exporters','nursery decor ecommerce store',
  'best nursery decor company','nursery decor online store','nursery decor private label','nursery decor D2C brand',

  // ── Smart Watches ─────────────────────────────────────────────────────────
  'smart watches brands','smart watches manufacturers','smart watches suppliers',
  'smart watches wholesalers','smart watches exporters','smart watches ecommerce store',
  'best smart watches company','smart watches online store','smart watches private label','smart watches D2C brand',

  // ── Fitness Bands ─────────────────────────────────────────────────────────
  'fitness bands brands','fitness bands manufacturers','fitness bands suppliers',
  'fitness bands wholesalers','fitness bands exporters','fitness bands ecommerce store',
  'best fitness bands company','fitness bands online store','fitness bands private label','fitness bands D2C brand',

  // ── Bluetooth Speakers ────────────────────────────────────────────────────
  'bluetooth speakers brands','bluetooth speakers manufacturers','bluetooth speakers suppliers',
  'bluetooth speakers wholesalers','bluetooth speakers exporters','bluetooth speakers ecommerce store',
  'best bluetooth speakers company','bluetooth speakers online store','bluetooth speakers private label','bluetooth speakers D2C brand',

  // ── Webcams ───────────────────────────────────────────────────────────────
  'webcams brands','webcams manufacturers','webcams suppliers',
  'webcams wholesalers','webcams exporters','webcams ecommerce store',
  'best webcams company','webcams online store','webcams private label','webcams D2C brand',

  // ── Microphones ───────────────────────────────────────────────────────────
  'microphones brands','microphones manufacturers','microphones suppliers',
  'microphones wholesalers','microphones exporters','microphones ecommerce store',
  'best microphones company','microphones online store','microphones private label','microphones D2C brand',

  // ── Keyboards ─────────────────────────────────────────────────────────────
  'keyboards brands','keyboards manufacturers','keyboards suppliers',
  'keyboards wholesalers','keyboards exporters','keyboards ecommerce store',
  'best keyboards company','keyboards online store','keyboards private label','keyboards D2C brand',

  // ── Wireless Chargers ─────────────────────────────────────────────────────
  'wireless chargers brands','wireless chargers manufacturers','wireless chargers suppliers',
  'wireless chargers wholesalers','wireless chargers exporters','wireless chargers ecommerce store',
  'best wireless chargers company','wireless chargers online store','wireless chargers private label','wireless chargers D2C brand',

  // ── Memory Cards ──────────────────────────────────────────────────────────
  'memory cards brands','memory cards manufacturers','memory cards suppliers',
  'memory cards wholesalers','memory cards exporters','memory cards ecommerce store',
  'best memory cards company','memory cards online store','memory cards private label','memory cards D2C brand',

  // ── Projectors ────────────────────────────────────────────────────────────
  'projectors brands','projectors manufacturers','projectors suppliers',
  'projectors wholesalers','projectors exporters','projectors ecommerce store',
  'best projectors company','projectors online store','projectors private label','projectors D2C brand',

  // ── Security Cameras ──────────────────────────────────────────────────────
  'security cameras brands','security cameras manufacturers','security cameras suppliers',
  'security cameras wholesalers','security cameras exporters','security cameras ecommerce store',
  'best security cameras company','security cameras online store','security cameras private label','security cameras D2C brand',

  // ── Notebooks ─────────────────────────────────────────────────────────────
  'notebooks brands','notebooks manufacturers','notebooks suppliers',
  'notebooks wholesalers','notebooks exporters','notebooks ecommerce store',
  'best notebooks company','notebooks online store','notebooks private label','notebooks D2C brand',

  // ── Journals ──────────────────────────────────────────────────────────────
  'journals brands','journals manufacturers','journals suppliers',
  'journals wholesalers','journals exporters','journals ecommerce store',
  'best journals company','journals online store','journals private label','journals D2C brand',

  // ── Planners ──────────────────────────────────────────────────────────────
  'planners brands','planners manufacturers','planners suppliers',
  'planners wholesalers','planners exporters','planners ecommerce store',
  'best planners company','planners online store','planners private label','planners D2C brand',

  // ── Office Supplies ───────────────────────────────────────────────────────
  'office supplies brands','office supplies manufacturers','office supplies suppliers',
  'office supplies wholesalers','office supplies exporters','office supplies ecommerce store',
  'best office supplies company','office supplies online store','office supplies private label','office supplies D2C brand',

  // ── Desk Accessories ──────────────────────────────────────────────────────
  'desk accessories brands','desk accessories manufacturers','desk accessories suppliers',
  'desk accessories wholesalers','desk accessories exporters','desk accessories ecommerce store',
  'best desk accessories company','desk accessories online store','desk accessories private label','desk accessories D2C brand',

  // ── Pen Sets ──────────────────────────────────────────────────────────────
  'pen sets brands','pen sets manufacturers','pen sets suppliers',
  'pen sets wholesalers','pen sets exporters','pen sets ecommerce store',
  'best pen sets company','pen sets online store','pen sets private label','pen sets D2C brand',

  // ── Filing Products ───────────────────────────────────────────────────────
  'filing products brands','filing products manufacturers','filing products suppliers',
  'filing products wholesalers','filing products exporters','filing products ecommerce store',
  'best filing products company','filing products online store','filing products private label','filing products D2C brand',

  // ── Business Gifts ────────────────────────────────────────────────────────
  'business gifts brands','business gifts manufacturers','business gifts suppliers',
  'business gifts wholesalers','business gifts exporters','business gifts ecommerce store',
  'best business gifts company','business gifts online store','business gifts private label','business gifts D2C brand',

  // ── Corporate Gifting ─────────────────────────────────────────────────────
  'corporate gifting brands','corporate gifting manufacturers','corporate gifting suppliers',
  'corporate gifting wholesalers','corporate gifting exporters','corporate gifting ecommerce store',
  'best corporate gifting company','corporate gifting online store','corporate gifting private label','corporate gifting D2C brand',

  // ── Office Furniture ──────────────────────────────────────────────────────
  'office furniture brands','office furniture manufacturers','office furniture suppliers',
  'office furniture wholesalers','office furniture exporters','office furniture ecommerce store',
  'best office furniture company','office furniture online store','office furniture private label','office furniture D2C brand',

  // ── Dash Cams ─────────────────────────────────────────────────────────────
  'dash cams brands','dash cams manufacturers','dash cams suppliers',
  'dash cams wholesalers','dash cams exporters','dash cams ecommerce store',
  'best dash cams company','dash cams online store','dash cams private label','dash cams D2C brand',

  // ── Tire Inflators ────────────────────────────────────────────────────────
  'tire inflators brands','tire inflators manufacturers','tire inflators suppliers',
  'tire inflators wholesalers','tire inflators exporters','tire inflators ecommerce store',
  'best tire inflators company','tire inflators online store','tire inflators private label','tire inflators D2C brand',

  // ── Seat Covers ───────────────────────────────────────────────────────────
  'seat covers brands','seat covers manufacturers','seat covers suppliers',
  'seat covers wholesalers','seat covers exporters','seat covers ecommerce store',
  'best seat covers company','seat covers online store','seat covers private label','seat covers D2C brand',

  // ── Bike Helmets ──────────────────────────────────────────────────────────
  'bike helmets brands','bike helmets manufacturers','bike helmets suppliers',
  'bike helmets wholesalers','bike helmets exporters','bike helmets ecommerce store',
  'best bike helmets company','bike helmets online store','bike helmets private label','bike helmets D2C brand',

  // ── Car Perfumes ──────────────────────────────────────────────────────────
  'car perfumes brands','car perfumes manufacturers','car perfumes suppliers',
  'car perfumes wholesalers','car perfumes exporters','car perfumes ecommerce store',
  'best car perfumes company','car perfumes online store','car perfumes private label','car perfumes D2C brand',

  // ── Resistance Bands ──────────────────────────────────────────────────────
  'resistance bands brands','resistance bands manufacturers','resistance bands suppliers',
  'resistance bands wholesalers','resistance bands exporters','resistance bands ecommerce store',
  'best resistance bands company','resistance bands online store','resistance bands private label','resistance bands D2C brand',

  // ── Dumbbells ─────────────────────────────────────────────────────────────
  'dumbbells brands','dumbbells manufacturers','dumbbells suppliers',
  'dumbbells wholesalers','dumbbells exporters','dumbbells ecommerce store',
  'best dumbbells company','dumbbells online store','dumbbells private label','dumbbells D2C brand',

  // ── Yoga Mats ─────────────────────────────────────────────────────────────
  'yoga mats brands','yoga mats manufacturers','yoga mats suppliers',
  'yoga mats wholesalers','yoga mats exporters','yoga mats ecommerce store',
  'best yoga mats company','yoga mats online store','yoga mats private label','yoga mats D2C brand',

  // ── Cricket Gear ──────────────────────────────────────────────────────────
  'cricket gear brands','cricket gear manufacturers','cricket gear suppliers',
  'cricket gear wholesalers','cricket gear exporters','cricket gear ecommerce store',
  'best cricket gear company','cricket gear online store','cricket gear private label','cricket gear D2C brand',

  // ── Camping Tents ─────────────────────────────────────────────────────────
  'camping tents brands','camping tents manufacturers','camping tents suppliers',
  'camping tents wholesalers','camping tents exporters','camping tents ecommerce store',
  'best camping tents company','camping tents online store','camping tents private label','camping tents D2C brand',

  // ── Dry Fruits ────────────────────────────────────────────────────────────
  'dry fruits brands','dry fruits manufacturers','dry fruits suppliers',
  'dry fruits wholesalers','dry fruits exporters','dry fruits ecommerce store',
  'best dry fruits company','dry fruits online store','dry fruits private label','dry fruits D2C brand',

  // ── Nuts ──────────────────────────────────────────────────────────────────
  'nuts brands','nuts manufacturers','nuts suppliers',
  'nuts wholesalers','nuts exporters','nuts ecommerce store',
  'best nuts company','nuts online store','nuts private label','nuts D2C brand',

  // ── Seeds ─────────────────────────────────────────────────────────────────
  'seeds brands','seeds manufacturers','seeds suppliers',
  'seeds wholesalers','seeds exporters','seeds ecommerce store',
  'best seeds company','seeds online store','seeds private label','seeds D2C brand',

  // ── Granola ───────────────────────────────────────────────────────────────
  'granola brands','granola manufacturers','granola suppliers',
  'granola wholesalers','granola exporters','granola ecommerce store',
  'best granola company','granola online store','granola private label','granola D2C brand',

  // ── Honey ─────────────────────────────────────────────────────────────────
  'honey brands','honey manufacturers','honey suppliers',
  'honey wholesalers','honey exporters','honey ecommerce store',
  'best honey company','honey online store','honey private label','honey D2C brand',

  // ── Organic Spices ────────────────────────────────────────────────────────
  'organic spices brands','organic spices manufacturers','organic spices suppliers',
  'organic spices wholesalers','organic spices exporters','organic spices ecommerce store',
  'best organic spices company','organic spices online store','organic spices private label','organic spices D2C brand',

  // ── Healthy Snacks ────────────────────────────────────────────────────────
  'healthy snacks brands','healthy snacks manufacturers','healthy snacks suppliers',
  'healthy snacks wholesalers','healthy snacks exporters','healthy snacks ecommerce store',
  'best healthy snacks company','healthy snacks online store','healthy snacks private label','healthy snacks D2C brand',

  // ── Chocolates ────────────────────────────────────────────────────────────
  'chocolates brands','chocolates manufacturers','chocolates suppliers',
  'chocolates wholesalers','chocolates exporters','chocolates ecommerce store',
  'best chocolates company','chocolates online store','chocolates private label','chocolates D2C brand',

  // ── Pickles ───────────────────────────────────────────────────────────────
  'pickles brands','pickles manufacturers','pickles suppliers',
  'pickles wholesalers','pickles exporters','pickles ecommerce store',
  'best pickles company','pickles online store','pickles private label','pickles D2C brand',

  // ── Gourmet Gift Hampers ──────────────────────────────────────────────────
  'gourmet gift hampers brands','gourmet gift hampers manufacturers','gourmet gift hampers suppliers',
  'gourmet gift hampers wholesalers','gourmet gift hampers exporters','gourmet gift hampers ecommerce store',
  'best gourmet gift hampers company','gourmet gift hampers online store','gourmet gift hampers private label','gourmet gift hampers D2C brand',
];

// This platform now defaults to e-commerce-ONLY scraping (Amazon, Flipkart, Meesho).
// General directory sources (google_maps, justdial, ...) only run if explicitly
// requested via the `sources` argument / API field.
// pageTarget 'all' = wide page sweep (see PAGE_SETS.all in each scraper) — far more
// pages than the original 'last' (4 pages), at the cost of a much longer run.
const DEFAULT_ECOMMERCE_CONFIG = {
  // 'mid' = pages [5,6,7,8] — avoids CAPTCHA on pages 1-4 that B2B keywords trigger.
  // 'early' [1-6] is fully blocked for manufacturer/wholesaler-style search terms.
  amazon:   { enabled: true, categories: ECOM_CATEGORIES, pageTarget: 'mid' },
  flipkart: { enabled: true, categories: ECOM_CATEGORIES, pageTarget: 'early' },
  // Meesho uses API interception (~5-6s/page) so 'all' (10 pages) is cheap.
  meesho:   { enabled: true, categories: ECOM_CATEGORIES, pageTarget: 'all' },
  // Shopsy pages 10/12 timeout constantly — 'mid' [4,5,6] avoids them.
  shopsy:   { enabled: true, categories: ECOM_CATEGORIES, pageTarget: 'mid' },
};

// Maps base search keyword to a valid Lead.model.js `category` enum value.
// All keyword variants (brands/manufacturers/D2C brand/etc.) not listed here
// fall back to 'other' automatically — that is fine and expected.
const SEARCH_TERM_TO_CATEGORY = {
  // ── Home Decor ────────────────────────────────────────────────────────────
  'wall art': 'home_decor', 'canvas painting': 'home_decor',
  'photo frames': 'home_decor', 'clocks': 'home_decor',
  'decorative mirrors': 'home_decor', 'candle holders': 'home_decor',
  'aroma diffusers': 'home_decor', 'planters': 'home_decor',
  'vases': 'home_decor', 'desk organizers': 'home_decor',
  'storage baskets': 'home_decor', 'shoe racks': 'home_decor',
  'bean bags': 'home_decor', 'rugs': 'home_decor',
  'dinner sets': 'home_decor', 'cutlery sets': 'home_decor',
  'kitchen organizers': 'home_decor', 'lunch boxes': 'home_decor',
  'water bottles': 'home_decor', 'flasks': 'home_decor',
  'home decor': 'home_decor', 'furniture': 'home_decor',
  'bedsheet': 'home_decor', 'curtains': 'home_decor',
  'office furniture': 'home_decor',

  // ── Skincare / Beauty / Grooming ──────────────────────────────────────────
  'grooming kits': 'skincare', 'nail care': 'skincare',
  'shaving kits': 'skincare', 'trimmers': 'skincare',
  'bath salts': 'skincare', 'body lotion': 'skincare',
  'hand cream': 'skincare', 'deodorants': 'skincare',
  'essential oils': 'skincare', 'massage oils': 'skincare',
  'skincare': 'skincare', 'face wash': 'skincare', 'serum': 'skincare',
  'moisturizer': 'skincare', 'sunscreen': 'skincare', 'makeup': 'skincare',
  'haircare': 'skincare', 'shampoo': 'skincare', 'soap': 'skincare',
  'perfume': 'skincare', 'body wash': 'skincare', 'cosmetics': 'skincare',

  // ── Supplements / Health ──────────────────────────────────────────────────
  'immunity boosters': 'supplements', 'sleep supplements': 'supplements',
  'collagen supplements': 'supplements', 'probiotics': 'supplements',
  'fitness supplements': 'supplements', 'meal replacement': 'supplements',
  'wellness kits': 'supplements', 'joint support': 'supplements',
  'supplements': 'supplements', 'vitamins': 'supplements',
  'protein powder': 'supplements', 'herbal tea': 'supplements',

  // ── Food & Beverage ───────────────────────────────────────────────────────
  'energy drinks': 'food', 'dry fruits': 'food', 'nuts': 'food',
  'seeds': 'food', 'granola': 'food', 'honey': 'food',
  'organic spices': 'food', 'healthy snacks': 'food',
  'chocolates': 'food', 'pickles': 'food', 'gourmet gift hampers': 'food',
  'coffee': 'food', 'tea': 'food', 'snacks': 'food', 'spices': 'food',

  // ── Accessories ───────────────────────────────────────────────────────────
  'caps': 'accessories', 'hats': 'accessories', 'scarves': 'accessories',
  'hair accessories': 'accessories', 'cufflinks': 'accessories',
  'travel bags': 'accessories', 'tote bags': 'accessories',
  'laptop bags': 'accessories', 'school bags': 'accessories',
  'sunglasses': 'accessories', 'watches': 'accessories', 'handbags': 'accessories',
  'wallets': 'accessories', 'belts': 'accessories', 'backpack': 'accessories',

  // ── Jewellery ─────────────────────────────────────────────────────────────
  'bracelets': 'jewellery', 'rings': 'jewellery',
  'jewellery': 'jewellery', 'earrings': 'jewellery', 'necklace': 'jewellery',
  'gold jewelry': 'jewellery', 'silver jewelry': 'jewellery',

  // ── Baby & Kids ───────────────────────────────────────────────────────────
  'educational toys': 'baby_products', 'wooden toys': 'baby_products',
  'puzzles': 'baby_products', 'board games': 'baby_products',
  'stem toys': 'baby_products', 'stationery kits': 'baby_products',
  'activity books': 'baby_products', 'learning kits': 'baby_products',
  'nursery decor': 'baby_products',

  // ── Electronics ───────────────────────────────────────────────────────────
  'smart watches': 'electronics', 'fitness bands': 'electronics',
  'bluetooth speakers': 'electronics', 'webcams': 'electronics',
  'microphones': 'electronics', 'keyboards': 'electronics',
  'wireless chargers': 'electronics', 'memory cards': 'electronics',
  'projectors': 'electronics', 'security cameras': 'electronics',
  'mobile accessories': 'electronics', 'gadgets': 'electronics',
  'earphones': 'electronics', 'power bank': 'electronics',

  // ── Stationery / Office ───────────────────────────────────────────────────
  'notebooks': 'other', 'journals': 'other', 'planners': 'other',
  'office supplies': 'other', 'desk accessories': 'other',
  'pen sets': 'other', 'filing products': 'other',
  'business gifts': 'other', 'corporate gifting': 'other',

  // ── Automotive ────────────────────────────────────────────────────────────
  'dash cams': 'automotive', 'tire inflators': 'automotive',
  'seat covers': 'automotive', 'bike helmets': 'automotive',
  'car perfumes': 'automotive', 'car accessories': 'automotive',

  // ── Sports & Fitness ──────────────────────────────────────────────────────
  'resistance bands': 'sports_fitness', 'dumbbells': 'sports_fitness',
  'yoga mats': 'sports_fitness', 'cricket gear': 'sports_fitness',
  'camping tents': 'sports_fitness', 'fitness equipment': 'sports_fitness',

  // ── Clothes ───────────────────────────────────────────────────────────────
  'shirt': 'clothes', 'tshirts': 'clothes', 'jeans': 'clothes',
  'jacket': 'clothes', 'dress': 'clothes', 'saree': 'clothes',
  'kurta men': 'clothes', 'kurta women': 'clothes', 'lehenga': 'clothes',

  // ── Shoes ─────────────────────────────────────────────────────────────────
  'shoes': 'shoes', 'sandals': 'shoes', 'sneakers': 'shoes', 'footwear': 'shoes',
};

function mapToValidCategory(searchTerm) {
  if (!searchTerm) return 'other';
  const key = String(searchTerm).trim().toLowerCase();
  return SEARCH_TERM_TO_CATEGORY[key] || 'other';
}

function getSellerEnricher() {
  return require('./enrichment/SellerEnricher'); // eslint-disable-line global-require
}

function getEcomEmailSender() {
  return require('../outreach/EcomEmailSender'); // eslint-disable-line global-require
}

function todayStr() {
  return dayjs().format('YYYY-MM-DD');
}

function sleep(minMs, maxMs) {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class ScraperOrchestrator {
  /**
   * Inject the Socket.io server so the orchestrator can emit real-time events.
   * Call once at app boot: ScraperOrchestrator.setIO(io)
   * @param {import('socket.io').Server} io
   */
  static setIO(io) {
    _io = io;
  }

  // ---------------------------------------------------------------------------
  // runDailyScrape
  // ---------------------------------------------------------------------------

  /**
   * Main entry-point. Run from a BullMQ worker or node-cron.
   * @param {string}   jobId        - MongoDB ObjectId of the ScraperJob document
   * @param {string[]} [sources]    - Limit to these sources; empty = use all enabled in SCRAPER_MAP
   * @param {object}   [ecommerce]  - E-commerce config: { amazon, flipkart, meesho, shopsy }
   *                                  Each key: { enabled, categories: string[], pageTarget: 'mid'|'last'|'both' }
   */
  async runDailyScrape(jobId, sources, ecommerce) {
    const date = todayStr();
    logger.info('[ScraperOrchestrator] Starting daily scrape', { date, jobId });

    const job = await ScraperJob.findById(jobId);
    if (!job) throw new Error(`ScraperJob ${jobId} not found`);

    // Resolve active sources: ONLY run general-directory sources (google_maps, justdial, ...)
    // if explicitly requested. Default behaviour is e-commerce-only (see DEFAULT_ECOMMERCE_CONFIG
    // below) — this platform no longer scrapes Google Maps / JustDial / etc. unless asked to.
    const activeSources = (sources && sources.length > 0)
      ? sources.filter((s) => SCRAPER_MAP[s])
      : [];

    job.status = 'running';
    job.startedAt = new Date();
    job.targetCount = env.SCRAPER_DAILY_TARGET;
    if (!job.sources || job.sources.length === 0) job.sources = activeSources;
    await job.save();

    let totalNew = 0;
    let totalScraped = 0;
    let totalDuplicates = 0;
    let totalErrors = 0;
    const sourceStats = {};
    const todayLeadIds = [];

    const dailyTarget = env.SCRAPER_DAILY_TARGET;
    const batchSize = env.SCRAPER_BATCH_SIZE;

    try {
      let continueLoop = activeSources.length > 0; // skip directory loop when no sources selected

      // Outer loop - rotate through query batches until daily target is met
      while (continueLoop && totalNew < dailyTarget) {
        // 1. Get query plan for today (filtered to active sources)
        let queryPlan = await this.getQueryPlan(date, activeSources);

        if (!queryPlan || queryPlan.length === 0) {
          logger.info('[ScraperOrchestrator] All combos exhausted - rotating plan');
          await this.rotateQueryPlan();
          queryPlan = await this.getQueryPlan(date, activeSources);

          if (!queryPlan || queryPlan.length === 0) {
            logger.warn('[ScraperOrchestrator] No queries available after rotation - stopping');
            continueLoop = false;
            break;
          }
        }

        // 2. Run all scrapers in parallel
        const scrapePromises = queryPlan.map((q) => this._runSingleScraper(q));
        const results = await Promise.allSettled(scrapePromises);

        // 3-6. Process each result
        for (let i = 0; i < results.length; i++) {
          const result = results[i];
          const queryItem = queryPlan[i];

          if (result.status === 'rejected') {
            totalErrors += 1;
            const errMsg = result.reason && result.reason.message
              ? result.reason.message
              : String(result.reason);
            logger.error('[ScraperOrchestrator] Scraper failed', {
              source: queryItem.source,
              city: queryItem.city,
              category: queryItem.category,
              page: queryItem.page,
              error: errMsg,
            });
            job.logs.push(
              'ERROR [' + queryItem.source + '/' + queryItem.city + '/' +
              queryItem.category + ' p' + queryItem.page + ']: ' + errMsg
            );
            await ScrapedQuery.findOneAndUpdate(
              { source: queryItem.source, city: queryItem.city, category: queryItem.category, page: queryItem.page },
              { lastScrapedAt: new Date(), exhausted: true },
              { upsert: true }
            );
            continue;
          }

          const rawLeads = result.value || [];
          totalScraped += rawLeads.length;
          sourceStats[queryItem.source] = (sourceStats[queryItem.source] || 0) + rawLeads.length;

          // Mark query as scraped
          await ScrapedQuery.findOneAndUpdate(
            { source: queryItem.source, city: queryItem.city, category: queryItem.category, page: queryItem.page },
            { lastScrapedAt: new Date(), exhausted: rawLeads.length === 0, $inc: { leadCount: rawLeads.length } },
            { upsert: true }
          );

          if (rawLeads.length === 0) continue;

          // 3. Dedup check via DedupService
          const dedupService = getDedupService();
          const newLeads = [];

          for (const rawLead of rawLeads) {
            if (!rawLead.phone) {
              totalDuplicates += 1;
              continue;
            }
            const dupResult = await dedupService.checkPhone(rawLead.phone);
            if (!dupResult.isNew) {
              totalDuplicates += 1;
            } else {
              newLeads.push({ ...rawLead, _dedupResult: dupResult });
            }
          }

          logger.info(
            '[ScraperOrchestrator] Dedup: ' + rawLeads.length + ' raw → ' +
            newLeads.length + ' new, ' + (rawLeads.length - newLeads.length) + ' dupes'
          );

          if (newLeads.length === 0) continue;

          // 4. Save new leads to MongoDB + register in SeenLead
          for (const leadData of newLeads) {
            try {
              const lead = await Lead.create({
                businessName: leadData.businessName,
                ownerName:    leadData.ownerName,
                phone:        leadData.phone,
                altPhone:     leadData.altPhone,
                email:        leadData.email,
                whatsapp:     leadData.whatsapp || leadData.phone,
                website:      leadData.website,
                address:      leadData.address,
                city:         leadData.city     || queryItem.city,
                state:        leadData.state,
                pincode:      leadData.pincode,
                category:     leadData.category || queryItem.category,
                source:       leadData.source   || queryItem.source,
                status:       'new',
                scrapedAt:    new Date(),
                scrapeDate:   date,
              });

              const { phoneHash, normalizedPhone } = leadData._dedupResult || {};
              if (phoneHash && normalizedPhone) {
                await dedupService.markAsSeen(phoneHash, normalizedPhone, queryItem.source);
              }

              totalNew += 1;
              todayLeadIds.push(lead._id);

              // 5. Emit Socket.io progress every batchSize leads
              if (totalNew % batchSize === 0) {
                this._emitProgress({
                  jobId, date, totalNew, totalScraped, totalDuplicates,
                  totalErrors, target: dailyTarget, sourceStats: Object.assign({}, sourceStats),
                });
              }

              // 6. Stop when daily target is met
              if (totalNew >= dailyTarget) {
                continueLoop = false;
                break;
              }
            } catch (saveErr) {
              if (saveErr.code === 11000) {
                totalDuplicates += 1;
              } else {
                totalErrors += 1;
                logger.error('[ScraperOrchestrator] Failed to save lead', {
                  phone: leadData.phone,
                  error: saveErr.message,
                });
              }
            }
          }

          // Brief delay between batches
          await sleep(env.SCRAPER_DELAY_MIN_MS, env.SCRAPER_DELAY_MAX_MS);
        }
      }

      // 8. Finalise job document
      job.status      = totalNew >= dailyTarget ? 'completed' : 'partial';
      job.scrapedCount   = totalScraped;
      job.newCount       = totalNew;
      job.duplicateCount = totalDuplicates;
      job.errorCount     = totalErrors;
      job.sourceStats    = sourceStats;
      job.completedAt    = new Date();
      job.logs.push(
        'Done: ' + totalNew + ' new / ' + totalScraped + ' scraped / ' +
        totalDuplicates + ' dupes / ' + totalErrors + ' errors'
      );
      await job.save();

      // Final progress event
      this._emitProgress({
        jobId, date, totalNew, totalScraped, totalDuplicates,
        totalErrors, target: dailyTarget,
        sourceStats: Object.assign({}, sourceStats), done: true,
      });

      logger.info('[ScraperOrchestrator] Daily scrape complete', {
        date, totalNew, totalScraped, totalDuplicates, totalErrors,
      });

      // 9. Run e-commerce pipeline — always runs. Uses the caller's config if provided,
      //    otherwise defaults to Amazon + Flipkart + Meesho (this platform's primary source).
      const ecommerceConfig = (ecommerce && typeof ecommerce === 'object')
        ? ecommerce
        : DEFAULT_ECOMMERCE_CONFIG;

      const ecomLeadIds = await this._runEcommercePipeline(ecommerceConfig, date, job);
      todayLeadIds.push(...ecomLeadIds);
      totalNew += ecomLeadIds.length;

      // 10. Trigger outreach queue for today's new leads
      if (todayLeadIds.length > 0) {
        await this._triggerOutreach(todayLeadIds);
      }

      return { success: true, totalNew, totalScraped, totalDuplicates, totalErrors, sourceStats };

    } catch (fatalErr) {
      logger.error('[ScraperOrchestrator] Fatal error', {
        error: fatalErr.message,
        stack: fatalErr.stack,
      });
      job.status = 'failed';
      job.completedAt = new Date();
      job.logs.push('FATAL: ' + fatalErr.message);
      await job.save();
      throw fatalErr;
    }
  }

  // ---------------------------------------------------------------------------
  // getQueryPlan
  // ---------------------------------------------------------------------------

  /**
   * Returns combos not yet scraped today (lastScrapedAt < today's midnight, exhausted=false).
   * @param {string} date          - YYYY-MM-DD
   * @param {string[]} [sources]   - Restrict to these source keys
   * @returns {Promise<Array<{source:string,city:string,category:string,page:number}>>}
   */
  async getQueryPlan(date, sources) {
    const startOfDay = dayjs(date).startOf('day').toDate();

    const alreadyScraped = await ScrapedQuery.find({
      $or: [
        { lastScrapedAt: { $gte: startOfDay } },
        { exhausted: true },
      ],
    }).select('source city category page').lean();

    const scrapedKeys = new Set(
      alreadyScraped.map((q) => q.source + '|' + q.city + '|' + q.category + '|' + q.page)
    );

    const cities = (env.SCRAPER_TARGET_CITIES && env.SCRAPER_TARGET_CITIES.length > 0)
      ? env.SCRAPER_TARGET_CITIES
      : TARGET_CITIES;

    const activeSources = (sources && sources.length > 0) ? sources : Object.keys(SCRAPER_MAP);
    const candidates = [];

    for (const source of activeSources) {
      for (const city of cities) {
        for (const category of CATEGORIES) {
          const key = source + '|' + city + '|' + category + '|1';
          if (!scrapedKeys.has(key)) {
            candidates.push({ source, city, category, page: 1 });
          }
        }
      }
    }

    // Shuffle for variety
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }

    return candidates.slice(0, env.SCRAPER_CONCURRENT_TABS);
  }

  // ---------------------------------------------------------------------------
  // rotateQueryPlan
  // ---------------------------------------------------------------------------

  /**
   * Generates next-page entries for productive queries and resets exhausted flags
   * so the scraper can continue scraping deeper pages.
   */
  async rotateQueryPlan() {
    logger.info('[ScraperOrchestrator] Rotating query plan to next page cycle');

    const productiveQueries = await ScrapedQuery.find({ leadCount: { $gt: 0 } }).lean();

    const bulkOps = productiveQueries.map((q) => ({
      updateOne: {
        filter: { source: q.source, city: q.city, category: q.category, page: q.page + 1 },
        update: {
          $setOnInsert: {
            source:    q.source,
            city:      q.city,
            category:  q.category,
            page:      q.page + 1,
            exhausted: false,
            leadCount: 0,
          },
        },
        upsert: true,
      },
    }));

    if (bulkOps.length > 0) {
      await ScrapedQuery.bulkWrite(bulkOps, { ordered: false });
    }

    // Reset exhausted flag so retries are possible
    await ScrapedQuery.updateMany(
      { exhausted: true },
      { $set: { exhausted: false, lastScrapedAt: null } }
    );

    logger.info(
      '[ScraperOrchestrator] Rotation complete: ' + bulkOps.length + ' next-page entries queued'
    );
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Executes the scraper for one query combo.
   * @private
   */
  async _runSingleScraper({ source, city, category, page }) {
    const scraperLoader = SCRAPER_MAP[source];
    if (!scraperLoader) {
      logger.warn('[ScraperOrchestrator] No scraper for source: ' + source);
      return [];
    }
    const scraper = scraperLoader();
    logger.info(
      '[ScraperOrchestrator] Scraping ' + source + ' | ' + city + ' | ' + category + ' | p' + page
    );
    const leads = await scraper.scrape({ source, city, category, page });
    logger.info(
      '[ScraperOrchestrator] ' + source + '/' + city + '/' + category + '/p' + page +
      ' -> ' + (Array.isArray(leads) ? leads.length : 0) + ' raw leads'
    );
    return Array.isArray(leads) ? leads : [];
  }

  /**
   * Broadcasts a scraper:progress Socket.io event.
   * Uses global.io (set in app.js) or the _io override from setIO().
   * @private
   */
  _emitProgress(payload) {
    const io = _io || global.io;
    if (io) {
      io.emit('scraper:progress', payload);
    }
  }

  /**
   * Runs the e-commerce scraper pipeline.
   * Flow: platform → seller names → SellerEnricher → dedup → save leads
   *
   * @param {object} ecommerceConfig  { amazon: { enabled, categories, pageTarget }, flipkart: ..., meesho: ... }
   * @param {string} date             YYYY-MM-DD
   * @param {object} job              ScraperJob mongoose document (for log appending)
   * @returns {Promise<ObjectId[]>}   Array of newly-saved lead IDs
   * @private
   */
  async _runEcommercePipeline(ecommerceConfig, date, job) {
    const newLeadIds = [];
    const dedupService = getDedupService();
    const enricher = getSellerEnricher();

    // Resolve enabled platforms + their scraper loaders/pageTargets up front.
    const platforms = [];
    for (const [platform, config] of Object.entries(ecommerceConfig)) {
      if (!config || !config.enabled) continue;
      const scraperLoader = ECOMMERCE_SCRAPER_MAP[platform];
      if (!scraperLoader) {
        logger.warn('[ScraperOrchestrator] No e-commerce scraper for: ' + platform);
        continue;
      }
      platforms.push({
        platform,
        scraperLoader,
        pageTarget: config.pageTarget || 'mid',
      });
    }
    if (platforms.length === 0) return newLeadIds;

    // All platforms share the same category list (DEFAULT_ECOMMERCE_CONFIG /
    // caller-provided config use identical `categories` per platform).
    const categories = Array.isArray(platforms[0] && ecommerceConfig[platforms[0].platform].categories) &&
      ecommerceConfig[platforms[0].platform].categories.length > 0
      ? ecommerceConfig[platforms[0].platform].categories
      : ECOM_CATEGORIES;

    // Shuffle categories so every 4-hour run hits a different random slice of
    // the 1000 keywords. Without shuffle, the same first ~30 categories are
    // scraped repeatedly (because 1000 cats × 8 min = 133 h per full pass) and
    // their seller pools become exhausted while the remaining 970 are never touched.
    const shuffled = [...categories];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    logger.info('[ScraperOrchestrator] E-commerce pipeline', {
      platforms: platforms.map(p => p.platform), totalCategories: shuffled.length,
    });

    // Categories OUTER, platforms run 2-at-a-time in parallel INNER.
    // Running all 4 platforms concurrently per category yields ~2x throughput
    // while keeping Chrome process count bounded (2 browsers at once vs 4).
    for (const searchTerm of shuffled) {
      for (let i = 0; i < platforms.length; i += 2) {
        const batch = platforms.slice(i, i + 2);
        await Promise.allSettled(
          batch.map(({ platform, scraperLoader, pageTarget }) =>
            this._runOneEcomCategory({
              platform, scraperLoader, searchTerm, pageTarget, date, dedupService, enricher, newLeadIds,
            })
          )
        );
      }

      // Hard-kill all Chrome after every category. Chrome's renderer/GPU child
      // processes survive a parent SIGKILL and accumulate across hundreds of
      // categories. This caps Chrome count to ≤ the current batch size.
      killAllChrome();

      job.logs.push(`E-commerce [${searchTerm}]: ${newLeadIds.length} leads so far`);
      await job.save().catch(() => {});
    }

    logger.info('[ScraperOrchestrator] E-commerce pipeline complete', { total: newLeadIds.length });
    return newLeadIds;
  }

  /**
   * Scrapes + enriches + saves leads for ONE (platform, category) combo.
   * Mutates `newLeadIds` in place (shared accumulator across the whole run).
   * @private
   */
  async _runOneEcomCategory({ platform, scraperLoader, searchTerm, pageTarget, date, dedupService, enricher, newLeadIds }) {
    const category = mapToValidCategory(searchTerm); // DB enum value (e.g. 'clothes')
    let sellerEntries = [];
    try {
      const scraper = scraperLoader();
      sellerEntries = await scraper.scrape({ category: searchTerm, pageTarget }); // searchTerm = actual keyword
      logger.info(
        '[ScraperOrchestrator] E-commerce raw sellers', { platform, searchTerm, category, count: sellerEntries.length }
      );
    } catch (err) {
      logger.error('[ScraperOrchestrator] E-commerce scraper error', {
        platform, searchTerm, error: err.message,
      });
      return;
    }

    if (!sellerEntries || sellerEntries.length === 0) return;

    // Separate sellers: those already have contact info vs those that need enrichment
    const alreadyEnriched = sellerEntries.filter(s => s.phone || s.email);
    const needsEnrich     = sellerEntries.filter(s => !s.phone && !s.email);

    logger.info(
      `[ScraperOrchestrator] ${platform}/${searchTerm}: ${sellerEntries.length} sellers, ` +
      `${alreadyEnriched.length} have contact from platform, ${needsEnrich.length} need enrichment`
    );

    const saveOne = async (raw, contact) => {
      // IMPORTANT: phone/email must be `undefined`, not `null`, when absent.
      // Lead.model.js has unique indexes on both — `email` is sparse (so
      // `undefined` is correctly skipped) but `phone` isn't even sparse.
      // An explicit `null` IS indexed; after the first lead saved with
      // phone/email=null, every subsequent insert missing that field
      // collides on the unique null slot and fails — silently miscounted as
      // a duplicate rather than surfaced as the schema bug it is.
      const leadData = {
        businessName: raw.sellerName || contact.businessName || raw.businessName,
        phone:        raw.phone      || contact.phone        || undefined,
        email:        raw.email      || contact.email        || undefined,
        website:      raw.website    || contact.website      || null,
        address:      raw.address    || contact.address      || '',
        city:         raw.city       || contact.city         || '',
        category,
        source:       platform,
        ecomPlatform: platform,
        ecomPage:     raw.pageNum,
        status:       'new',
        scrapedAt:    new Date(),
        scrapeDate:   date,
      };

      if (leadData.phone) {
        const dupCheck = await dedupService.checkPhone(leadData.phone);
        if (!dupCheck.isNew) return;
        leadData.whatsapp = leadData.phone;
        try {
          const saved = await Lead.create(leadData);
          await dedupService.markAsSeen(dupCheck.phoneHash, dupCheck.normalizedPhone, platform);
          newLeadIds.push(saved._id);
          if (saved.email) {
            getEcomEmailSender().sendEcomLeadEmail(saved).catch((e) =>
              logger.warn('[ScraperOrchestrator] Real-time email failed: ' + e.message)
            );
          }
        } catch (e) {
          if (e.code !== 11000) logger.error('[ScraperOrchestrator] E-com save error', { error: e.message });
        }
      } else if (leadData.email && leadData.businessName && leadData.businessName.length >= 3) {
        // No phone, but has email — still worth saving + emailing.
        try {
          const saved = await Lead.create(leadData);
          newLeadIds.push(saved._id);
          getEcomEmailSender().sendEcomLeadEmail(saved).catch((e) =>
            logger.warn('[ScraperOrchestrator] Real-time email failed: ' + e.message)
          );
        } catch (e) {
          if (e.code !== 11000) logger.error('[ScraperOrchestrator] E-com save (email-only) error', { error: e.message });
        }
      }
      // else: no phone AND no email — Lead.model.js's `phone` unique index
      // isn't sparse, so only ONE lead could EVER have it missing; not
      // actionable for outreach anyway, so skip rather than waste a doomed
      // insert (and don't miscount the resulting 11000 error as a dupe).
    };

    // Sellers that already have data — save right away, no enrichment wait.
    for (const s of alreadyEnriched) {
      await saveOne(s, s);
    }

    // Sellers missing contact info — enrich AND save per-batch (not after the
    // whole category finishes) so leads land in the DB every ~10-15s.
    // 2 tabs × 2 parallel platforms = 4 concurrent Chrome tabs — safe after
    // adding --disable-crash-reporter + init:true to prevent zombie accumulation.
    // (3 tabs × 2 platforms = 6 tabs caused "Target.createTarget timed out" crashes)
    const ENRICH_BATCH = 2;
    const ENRICH_CAP   = 15;
    const toEnrich     = needsEnrich.slice(0, ENRICH_CAP);

    // One browser session for ALL batches in this category (not one launch
    // per batch) — keeps Chrome process count bounded for long unattended runs.
    await enricher.beginSession();
    try {
      for (let i = 0; i < toEnrich.length; i += ENRICH_BATCH) {
        const batch = toEnrich.slice(i, i + ENRICH_BATCH);
        try {
          const enriched = await enricher.enrichBatch(
            batch.map((s) => ({ sellerName: s.sellerName || s.businessName, category: searchTerm }))
          );
          for (let j = 0; j < batch.length; j++) {
            await saveOne(batch[j], enriched[j] || {});
          }
        } catch (e) {
          logger.warn('[ScraperOrchestrator] SellerEnricher batch failed: ' + e.message);
        }
      }
    } finally {
      await enricher.endSession();
    }
  }

  getDefaultCategories() {
    return [...ECOM_CATEGORIES];
  }

  /**
   * Enqueues new leads into the outreach pipeline for the first active campaign.
   * @private
   * @param {import('mongoose').Types.ObjectId[]} leadIds
   */
  async _triggerOutreach(leadIds) {
    try {
      const Campaign = require('../../models/Campaign.model'); // eslint-disable-line global-require
      const outreachOrchestrator = getOutreachOrchestrator();

      const activeCampaign = await Campaign.findOne({ status: 'active' }).lean();
      if (!activeCampaign) {
        logger.warn('[ScraperOrchestrator] No active campaign - outreach skipped for ' + leadIds.length + ' leads');
        const io = _io || global.io;
        if (io) {
          io.emit('scraper:no-campaign', {
            leadCount: leadIds.length,
            message: `Scraper saved ${leadIds.length} leads but no active campaign was found. Go to Outreach → Launch Campaign to start sending.`,
          });
        }
        return;
      }

      logger.info(
        '[ScraperOrchestrator] Queueing ' + leadIds.length + ' leads for outreach',
        { campaignId: activeCampaign._id }
      );

      const ECOM_SOURCES = ['amazon', 'flipkart', 'meesho', 'shopsy'];
      const OUTREACH_BATCH = 20;
      for (let i = 0; i < leadIds.length; i += OUTREACH_BATCH) {
        const batchIds = leadIds.slice(i, i + OUTREACH_BATCH);
        const leads = await Lead.find({ _id: { $in: batchIds } }).lean();
        await Promise.allSettled(
          leads.map((lead) => {
            // E-commerce leads with an email already got a real-time, personalised
            // email from _runEcommercePipeline — don't queue a second (generic) one.
            if (ECOM_SOURCES.includes(lead.source) && lead.email) {
              const remainingChannels = (activeCampaign.channels || []).filter((c) => c !== 'email');
              if (remainingChannels.length === 0) return Promise.resolve();
              return outreachOrchestrator.processLead(lead, String(activeCampaign._id), remainingChannels);
            }
            return outreachOrchestrator.processLead(lead, String(activeCampaign._id));
          })
        );
      }

      logger.info('[ScraperOrchestrator] Outreach queue population complete');
    } catch (err) {
      logger.error('[ScraperOrchestrator] Failed to trigger outreach', { error: err.message });
    }
  }
}

module.exports = new ScraperOrchestrator();
