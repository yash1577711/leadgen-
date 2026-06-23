'use strict';

const { Worker } = require('bullmq');
const Redis = require('ioredis');
const fs = require('fs');
const env = require('../../../config/env');
const logger = require('../../../config/logger');
const ScraperJob = require('../../../models/ScraperJob.model');
const { addScraperJob } = require('../scraperQueue');

// Kill every Chrome/Chromium process inside this container via /proc so we
// don't depend on pkill being installed. Called when a job times out or fails
// so that the abandoned runDailyScrape (which Promise.race leaves running in
// the background) cannot keep accumulating zombie processes.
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
    if (killed > 0) logger.info(`Scraper worker: killed ${killed} Chrome processes after job end`);
  } catch (_) {}
}

// Hard time limit per scrape run. If Puppeteer hangs but the event loop stays
// responsive (so BullMQ never detects a stall), this Promise.race kills the job
// cleanly so the failed handler can requeue it after 5 min.
const SCRAPE_TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours

// ---------------------------------------------------------------------------
// Redis connection (same pattern as queues)
// ---------------------------------------------------------------------------
const redisConnection = {
  host: (() => {
    try { const url = new URL(env.REDIS_URL); return url.hostname; } catch (_) { return '127.0.0.1'; }
  })(),
  port: (() => {
    try { const url = new URL(env.REDIS_URL); return Number(url.port) || 6379; } catch (_) { return 6379; }
  })(),
  password: (() => {
    try { const url = new URL(env.REDIS_URL); return url.password || undefined; } catch (_) { return undefined; }
  })(),
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
};

// ---------------------------------------------------------------------------
// Socket.io accessor
// The Socket.io server instance is attached to global.io by the main app file.
// Using a lazy accessor avoids circular-require issues at boot time.
// ---------------------------------------------------------------------------
function getIO() {
  return global.io || null;
}

function emitProgress(event, payload) {
  const io = getIO();
  if (io) {
    io.emit(event, payload);
  }
}

// ---------------------------------------------------------------------------
// Job processor
// ---------------------------------------------------------------------------
async function processScraperJob(job) {
  logger.info('Scraper job started', { jobId: job.id, data: job.data });

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  // The controller already created the ScraperJob doc and passed its ID in job.data.
  // For cron-triggered runs that bypass the controller, create one if missing.
  const existingId = job.data && job.data.scraperJobId;
  let scraperJobId;

  if (existingId) {
    scraperJobId = existingId;
  } else {
    const newDoc = await ScraperJob.create({
      jobDate: today,
      status: 'running',
      targetCount: env.SCRAPER_DAILY_TARGET,
      startedAt: new Date(),
    });
    scraperJobId = newDoc._id.toString();
  }

  emitProgress('scraper:started', {
    jobId: job.id,
    scraperJobId,
    jobDate: today,
  });

  await job.updateProgress(5);

  // Lazy-load to avoid circular deps at boot time
  let ScraperOrchestrator;
  try {
    ScraperOrchestrator = require('../../scraper/ScraperOrchestrator');
  } catch (err) {
    throw new Error('ScraperOrchestrator not found: ' + err.message);
  }

  // Pass sources and e-commerce config from job data
  const sources   = (job.data && Array.isArray(job.data.sources) && job.data.sources.length > 0)
    ? job.data.sources
    : [];
  const ecommerce = (job.data && job.data.ecommerce) || null;

  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => {
      // Promise.race abandons runDailyScrape but doesn't cancel it.
      // Kill all Chrome now so the orphaned run can't keep accumulating processes.
      killAllChrome();
      reject(new Error(`Scrape exceeded ${SCRAPE_TIMEOUT_MS / 3600000}h limit — auto-restarting`));
    }, SCRAPE_TIMEOUT_MS)
  );

  const result = await Promise.race([
    ScraperOrchestrator.runDailyScrape(scraperJobId, sources, ecommerce),
    timeoutPromise,
  ]);

  await job.updateProgress(100);

  emitProgress('scraper:completed', {
    jobId: job.id,
    scraperJobId,
    result,
  });

  logger.info('Scraper job completed', { jobId: job.id, result });
  return result;
}

// ---------------------------------------------------------------------------
// Worker instance
// ---------------------------------------------------------------------------
const scraperWorker = new Worker('scraper-jobs', processScraperJob, {
  connection: redisConnection,
  concurrency: 1,
  lockDuration: 14400000,  // 4 hours — covers a full scrape run
  lockRenewTime: 60000,    // Renew every 60 s
  maxStalledCount: 0,      // Stalled job → immediately failed (not retried from stall)
                           // The failed handler requeues, so stalls self-heal within minutes.
});

// ---------------------------------------------------------------------------
// Worker event listeners
// ---------------------------------------------------------------------------
scraperWorker.on('active', (job) => {
  logger.info('Scraper worker: job active', { jobId: job.id });
});

scraperWorker.on('completed', async (job, returnValue) => {
  logger.info('Scraper worker: job completed', { jobId: job.id, returnValue });

  // Auto-requeue: keep scraping 24/7 by immediately scheduling the next run
  // 2-minute delay lets Chrome / Puppeteer processes fully clean up between runs.
  try {
    const today = new Date().toISOString().slice(0, 10);
    await addScraperJob(
      { source: 'auto', triggeredAt: new Date().toISOString() },
      { delay: 2 * 60 * 1000 } // 2 minutes
    );
    logger.info('Scraper worker: next run queued (2-min delay)');
  } catch (err) {
    logger.error('Scraper worker: failed to re-queue next run', { error: err.message });
  }
});

scraperWorker.on('failed', async (job, err) => {
  // Kill any Chrome processes left over from the failed/timed-out run before
  // requeuing. Prevents the abandoned runDailyScrape from accumulating zombies.
  killAllChrome();

  logger.error('Scraper worker: job failed', {
    jobId: job ? job.id : 'unknown',
    error: err.message,
    stack: err.stack,
  });

  // Update the ScraperJob document to 'failed' or 'partial'
  try {
    const today = new Date().toISOString().slice(0, 10);
    const scraperJobDoc = await ScraperJob.findOne({ jobDate: today });
    if (scraperJobDoc && scraperJobDoc.status === 'running') {
      scraperJobDoc.status = scraperJobDoc.scrapedCount > 0 ? 'partial' : 'failed';
      scraperJobDoc.completedAt = new Date();
      scraperJobDoc.logs.push('JOB FAILED: ' + err.message);
      await scraperJobDoc.save();
    }
  } catch (dbErr) {
    logger.error('Failed to update ScraperJob on worker failure', { error: dbErr.message });
  }

  emitProgress('scraper:failed', {
    jobId: job ? job.id : null,
    error: err.message,
  });

  // Auto-requeue even on failure so the 24/7 loop never permanently breaks.
  // 5-minute delay gives Puppeteer processes time to fully clean up after a crash.
  try {
    await addScraperJob(
      { source: 'auto-restart', triggeredAt: new Date().toISOString() },
      { delay: 5 * 60 * 1000 }
    );
    logger.info('Scraper worker: next run re-queued after failure (5-min delay)');
  } catch (requeueErr) {
    logger.error('Scraper worker: failed to re-queue after failure', { error: requeueErr.message });
  }
});

scraperWorker.on('error', (err) => {
  logger.error('Scraper worker error', { error: err.message });
});

scraperWorker.on('stalled', async (jobId) => {
  // maxStalledCount:0 means BullMQ moves this to failed immediately.
  // The failed handler will requeue. Just log here.
  logger.warn('Scraper worker: job stalled — will be moved to failed and requeued', { jobId });
});

// ---------------------------------------------------------------------------
// Watchdog — last-resort self-healing
// Runs every 30 min. If a job has been active for >5 hours (meaning the
// 4-hour timeout promise didn't fire AND BullMQ stall detection didn't trigger),
// we forcibly clear it from Redis and requeue. Covers the case where the Node.js
// event loop is completely frozen (Chrome OOM, etc.).
// ---------------------------------------------------------------------------
const watchdogRedis = new Redis({
  host: redisConnection.host,
  port: redisConnection.port,
  password: redisConnection.password,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

const WATCHDOG_INTERVAL_MS = 30 * 60 * 1000;   // check every 30 min
const STUCK_THRESHOLD_MS   = 5 * 60 * 60 * 1000; // 5 hours

setInterval(async () => {
  try {
    const activeIds = await watchdogRedis.lrange('bull:scraper-jobs:active', 0, -1);
    for (const jobId of activeIds) {
      const processedOn = await watchdogRedis.hget(`bull:scraper-jobs:${jobId}`, 'processedOn');
      if (processedOn && Date.now() - Number(processedOn) > STUCK_THRESHOLD_MS) {
        logger.warn(`Scraper watchdog: job ${jobId} stuck >5h — force clearing and requeuing`);
        await watchdogRedis.del('bull:scraper-jobs:active');
        await watchdogRedis.del(`bull:scraper-jobs:${jobId}:lock`);
        await addScraperJob(
          { source: 'watchdog', triggeredAt: new Date().toISOString() },
          { delay: 30 * 1000 } // 30 s to let Chrome processes die
        );
      }
    }
  } catch (err) {
    logger.error('Scraper watchdog error', { error: err.message });
  }
}, WATCHDOG_INTERVAL_MS);

module.exports = scraperWorker;
