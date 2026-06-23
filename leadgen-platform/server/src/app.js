'use strict';

// ─── 1. Load and validate environment variables FIRST ────────────────────────
// env.js calls dotenv.config() and throws if any required variable is missing.
const env = require('./config/env');

// ─── 2. Core deps ─────────────────────────────────────────────────────────────
const http         = require('http');
const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const cookieParser = require('cookie-parser');

// ─── 3. Config & infrastructure ──────────────────────────────────────────────
const logger             = require('./config/logger');
const { connectDB }      = require('./config/database');
// Import Redis client so the connection is established at boot time
require('./config/redis');

// ─── 4. Middleware ────────────────────────────────────────────────────────────
const requestLogger  = require('./middleware/requestLogger.middleware');
const errorHandler   = require('./middleware/errorHandler.middleware');

// ─── 5. Routes ────────────────────────────────────────────────────────────────
const apiRouter = require('./routes/index');

// ─── 6. Services that need to be started at boot ─────────────────────────────
const scraperWorker    = require('./services/queue/workers/scraper.worker');   // starts BullMQ worker
const outreachWorker   = require('./services/queue/workers/outreach.worker');  // starts BullMQ worker
const ScraperOrchestrator = require('./services/scraper/ScraperOrchestrator');
const { startDailyScrapeJob, stopDailyScrapeJob } = require('./jobs/dailyScrapeJob');
const { scraperQueue, addScraperJob } = require('./services/queue/scraperQueue');

// ─────────────────────────────────────────────────────────────────────────────
// Express app
// ─────────────────────────────────────────────────────────────────────────────

const app = express();

// Trust nginx reverse-proxy (needed for rate-limit & IP detection behind Docker)
app.set('trust proxy', 1);

// ── Security ──────────────────────────────────────────────────────────────────
app.use(
  helmet({
    // Allow Socket.io to function (relaxed CSP in development)
    contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
  })
);

// ── CORS ──────────────────────────────────────────────────────────────────────
// In development, accept any localhost origin (Vite may use a different port).
const corsOrigin = env.NODE_ENV === 'production'
  ? env.CLIENT_URL
  : (origin, cb) => {
      if (!origin || /^https?:\/\/localhost(:\d+)?$/.test(origin)) return cb(null, true);
      cb(new Error('Not allowed by CORS'));
    };

app.use(
  cors({
    origin:      corsOrigin,
    credentials: true,                // allow cookies to be sent cross-origin
    methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
    ],
  })
);

// ── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ── Cookie parser ─────────────────────────────────────────────────────────────
app.use(cookieParser());

// ── Request logger ────────────────────────────────────────────────────────────
app.use(requestLogger);

// ── API routes ────────────────────────────────────────────────────────────────
app.use('/api/v1', apiRouter);

// ── 404 catch-all ─────────────────────────────────────────────────────────────
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: 'Route not found: ' + req.method + ' ' + req.originalUrl,
  });
});

// ── Global error handler (must be last) ───────────────────────────────────────
app.use(errorHandler);

// ─────────────────────────────────────────────────────────────────────────────
// HTTP server + Socket.io
// ─────────────────────────────────────────────────────────────────────────────

const httpServer = http.createServer(app);

// Initialise Socket.io
const { Server: SocketIOServer } = require('socket.io');
const io = new SocketIOServer(httpServer, {
  cors: {
    origin:      env.CLIENT_URL,
    methods:     ['GET', 'POST'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
});

// Make `io` globally accessible so workers & orchestrators can emit events
// without creating circular dependencies.
global.io = io;

// ScraperOrchestrator uses global.io for Socket.io events (set above).
// No explicit injection needed — the orchestrator reads global.io at emit time.

io.on('connection', (socket) => {
  logger.info('Socket.io: client connected', { socketId: socket.id });

  socket.on('disconnect', (reason) => {
    logger.info('Socket.io: client disconnected', { socketId: socket.id, reason });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Boot sequence
// ─────────────────────────────────────────────────────────────────────────────

async function startServer() {
  try {
    // 1. Connect to MongoDB
    await connectDB();
    logger.info('MongoDB connected');

    // 2. Start HTTP server
    const PORT = env.PORT || 5000;
    await new Promise((resolve, reject) => {
      httpServer.listen(PORT, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
    logger.info('Server listening on port ' + PORT);
    logger.info('Environment: ' + env.NODE_ENV);
    logger.info('Client URL:  ' + env.CLIENT_URL);

    // 3. Clean up ScraperJobs stuck in 'running' from a previous crash
    //    (prevents the /start endpoint from blocking new runs with a 409)
    try {
      const ScraperJob = require('./models/ScraperJob.model');
      const staleThreshold = new Date(Date.now() - 10 * 60 * 1000);
      const fixed = await ScraperJob.updateMany(
        { status: 'running', startedAt: { $lt: staleThreshold } },
        { $set: { status: 'partial', completedAt: new Date() }, $push: { logs: 'Auto-closed: server restarted' } }
      );
      if (fixed.modifiedCount > 0) {
        logger.info(`Startup: recovered ${fixed.modifiedCount} stale ScraperJob(s) from previous crash`);
      }
    } catch (cleanupErr) {
      logger.warn('Startup: ScraperJob cleanup failed', { error: cleanupErr.message });
    }

    // 4. Wati WhatsApp — HTTP API, no initialization needed at boot.
    //    Credentials are checked per-message in WatiService.

    // 5. BullMQ workers are started by requiring the worker modules above.
    scraperWorker.on('ready', () => logger.info('BullMQ scraper worker ready'));
    outreachWorker.on('ready', () => logger.info('BullMQ outreach worker ready'));

    // 6. Start daily cron job
    startDailyScrapeJob();
    logger.info('Daily scrape cron job scheduled: ' + env.SCRAPER_SCHEDULE_CRON);

    // 7. WhatsApp Multi-Service boot: reset stale states and init queue drain
    try {
      const WAMulti = require('./services/outreach/WhatsAppMultiService');
      await WAMulti.restoreOnBoot();
      logger.info('WhatsApp multi-service initialised');
    } catch (waErr) {
      logger.warn('Startup: WhatsApp multi-service boot failed', { error: waErr.message });
    }

    // 9. Ensure 24/7 scraping.
    //    On restart, BullMQ "active" jobs are orphaned — their worker died but
    //    the lock persists. We drain them so they don't block a fresh run, then
    //    always ensure at least one job is waiting to start immediately.
    try {
      // Drain orphaned active jobs (move back to waiting via stall detection)
      const activeJobs = await scraperQueue.getActive();
      for (const job of activeJobs) {
        try {
          await job.moveToFailed(new Error('Server restarted — orphaned job discarded'), 'no-token', true);
          logger.info(`Startup: discarded orphaned scraper job ${job.id}`);
        } catch (_) {
          // moveToFailed needs the token; if it fails just leave it — the
          // stall-checker will expire it automatically after lockDuration.
        }
      }

      const [waiting, delayed] = await Promise.all([
        scraperQueue.getWaitingCount(),
        scraperQueue.getDelayedCount(),
      ]);
      if (waiting === 0 && delayed === 0) {
        await addScraperJob({ source: 'boot', triggeredAt: new Date().toISOString() });
        logger.info('Startup: queued a new scraper run immediately');
      } else {
        logger.info(`Startup: scraper queue has jobs (waiting=${waiting} delayed=${delayed}) — skipping auto-start`);
      }
    } catch (queueErr) {
      logger.warn('Startup: could not check/start scraper queue', { error: queueErr.message });
    }

  } catch (err) {
    logger.error('Fatal error during server startup', {
      error: err.message,
      stack: err.stack,
    });
    process.exit(1);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Graceful shutdown
// ─────────────────────────────────────────────────────────────────────────────

async function gracefulShutdown(signal) {
  logger.info('Graceful shutdown initiated', { signal });

  // Stop cron job
  stopDailyScrapeJob();

  // Close BullMQ workers
  try {
    await Promise.all([
      scraperWorker.close(),
      outreachWorker.close(),
    ]);
    logger.info('BullMQ workers closed');
  } catch (err) {
    logger.warn('Error closing BullMQ workers', { error: err.message });
  }

  // Close HTTP server (stop accepting new connections)
  httpServer.close((err) => {
    if (err) {
      logger.error('Error closing HTTP server', { error: err.message });
      process.exit(1);
    } else {
      logger.info('HTTP server closed');
      process.exit(0);
    }
  });

  // Force exit after 15 seconds if graceful shutdown stalls
  setTimeout(() => {
    logger.error('Graceful shutdown timed out – forcing exit');
    process.exit(1);
  }, 15_000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

// Catch unhandled promise rejections so they don't silently swallow errors
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled promise rejection', {
    reason: reason instanceof Error ? reason.message : String(reason),
    stack:  reason instanceof Error ? reason.stack : undefined,
  });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message, stack: err.stack });
  process.exit(1);
});

// ─────────────────────────────────────────────────────────────────────────────
// Start
// ─────────────────────────────────────────────────────────────────────────────

startServer();

module.exports = app; // exported for testing
