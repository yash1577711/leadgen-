# LeadGen Platform — Claude Code Context

## Project Overview
MERN stack lead generation platform that scrapes e-commerce sellers (Amazon, Flipkart, Meesho, Shopsy), enriches them with contact info, and does WhatsApp/email outreach. Runs 24/7 on a VPS.

## VPS & Deployment

| Item | Value |
|---|---|
| VPS IP | 103.118.183.166 |
| SSH | root@103.118.183.166 port 22, password 1KkmQAoKO5FM1Jh |
| App path | /opt/leadgen-platform/ |
| Stack | Docker Compose, 5 containers |

### Containers
```
nginx     port 80 (public), 443
server    port 5000 (internal) - Node.js API + BullMQ workers + Puppeteer
client    port 3000 (internal) - React/Vite frontend
mongodb   port 27017 (internal)
redis     port 6379 (internal) - no password configured internally
```

### Deploy Command (always use this)
```
docker compose build server client && docker compose up -d server client
```

### File Upload (Python paramiko SFTP)
```python
import paramiko, os
ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('103.118.183.166', 22, 'root', '1KkmQAoKO5FM1Jh', timeout=30)
sftp = ssh.open_sftp()
sftp.put(local_path, remote_path)   # remote_path = /opt/leadgen-platform/...
sftp.close()
# then: ssh.exec_command('cd /opt/leadgen-platform && docker compose build server client && docker compose up -d server client')
```

### Environment
- .env at /opt/leadgen-platform/.env (chmod 600)
- MONGO_ROOT_PASSWORD=ehEOdSumCa7cYh45iQY1zsF7Ic-Dv6zd
- REDIS_PASSWORD=shL_lOWj3GrA76urFTj9x_DhlYiyQIKN (redis runs without auth internally)
- EMAIL_USER=yk1577711@gmail.com, GMAIL_APP_PASSWORD=jvtn uvld nibo dbzz
- Admin: cruzendev@gmail.com / yashdev@ and cruzenhead@gmail.com / headdev@

---

## CRITICAL: lucide-react v0.294.0 Icon Restrictions

These icons DO NOT EXIST in v0.294.0 and WILL CRASH the bundle:
  ToggleLeft, ToggleRight, Edit2, UserCog

Safe icons: Smartphone, Shield, Settings, CheckCircle, XCircle, Loader2, Save, Send,
Wifi, WifiOff, RefreshCw, LogOut, MessageSquare, Clock, Inbox, Plus, Trash2, User,
Phone, ThumbsUp, ThumbsDown, Bell, BarChart2, Home, ChevronDown, AlertCircle, Info

---

## Tech Stack
- Backend: Node.js + Express, Mongoose, BullMQ, Socket.io, Puppeteer + stealth plugin
- Frontend: React + Vite, Tailwind CSS, lucide-react v0.294.0
- DB: MongoDB 7.0
- Queue: Redis + BullMQ (queues: scraper-jobs, outreach-jobs)
- WhatsApp QR: whatsapp-web.js multi-instance

---

## API Pattern
- Base: /api/v1/
- Auth: JWT token in localStorage key 'token'
- axios via services/api.js: api.get('/path') -> res.data = full response, res.data.data = payload
- All routes protected by authMiddleware except /auth/*

---

## MongoDB Models

AppSettings (single doc key:'global') - key fields:
  whatsappMode: 'qr' | 'wati' | 'aisensy' | 'off'
  waMessageTemplate: String
  watiApiEndpoint, watiAccessToken, watiTemplateName: String
  aisensyApiKey, aisensyCampaignName, aisensyUserName: String

Lead - status enum: new / processing / good_lead / not_interested / contacted
WhatsAppQueue - status: pending / sending / sent / failed / not_on_whatsapp
WhatsAppInstance - WA account instances for QR mode
ScraperJob - scraper run history
Campaign - outreach campaigns

---

## WhatsApp 3-Mode System

### Modes
- qr: whatsapp-web.js multi-instance, 45-120s delays, 80/day cap per number
- wati: official WA Business API via WATI, template-based, no ban risk
- aisensy: AiSensy campaign API, no ban risk
- off: all sending disabled

Mutex: only ONE mode active at a time, enforced by WhatsAppDispatcher.

### Key Files
```
server/src/services/outreach/WhatsAppDispatcher.js   <- routing layer, mutex
server/src/services/outreach/WhatsAppMultiService.js <- QR multi-instance
server/src/services/outreach/WatiService.js          <- WATI HTTP API
server/src/services/outreach/AiSensyService.js       <- AiSensy HTTP API
server/src/routes/whatsapp.routes.js                 <- all /api/v1/whatsapp/* routes
```

### WhatsApp API Routes
```
GET  /api/v1/whatsapp/mode                  - full status (activeMode, queue, configs)
PUT  /api/v1/whatsapp/mode                  - switch mode { mode: 'qr'|'wati'|'aisensy'|'off' }
GET  /api/v1/whatsapp/wati/templates        - list WATI templates live from account
PUT  /api/v1/whatsapp/wati/config           - save WATI credentials
POST /api/v1/whatsapp/wati/test             - test WATI connection
GET  /api/v1/whatsapp/aisensy/campaigns     - list AiSensy campaigns live from account
PUT  /api/v1/whatsapp/aisensy/config        - save AiSensy credentials
POST /api/v1/whatsapp/aisensy/test          - test AiSensy connection
GET/POST/DELETE /api/v1/whatsapp/instances  - manage QR instances
POST /api/v1/whatsapp/instances/:id/connect    - start (shows QR via socket)
POST /api/v1/whatsapp/instances/:id/disconnect - stop
GET  /api/v1/whatsapp/queue                 - queue stats
GET/PUT /api/v1/whatsapp/template           - QR mode message template
```

### Important: Credential Storage
Dashboard saves to MongoDB AppSettings. Does NOT touch .env.
MongoDB credentials override .env on every send. No restart needed.

### WA Sessions
Stored at /app/whatsapp-sessions/ in container (mapped to ./server/whatsapp-sessions/ on host).
On boot: restoreOnBoot() reconnects all active instances that have session files on disk.

### Known Chrome Lock Issue
After container restart, Chrome may show "profile in use by another process".
Fix: go to /whatsapp -> QR Accounts tab -> click Connect to force fresh launch.

---

## Scraper System

### Flow (24/7)
BullMQ worker (concurrency 1) runs ScraperOrchestrator.runDailyScrape().
On complete: auto-requeues next job with 2-min delay.
On failure: auto-requeues with 5-min delay.
Lock duration: 4 hours.

### E-commerce Pipeline
For each of 170 categories:
  1. Amazon + Flipkart scrape in parallel (batch of 2)
  2. Then Meesho + Shopsy in parallel (batch of 2)
  Each platform:
    - Search pages -> product pages -> seller profile pages (AmazonScraper)
    - SellerEnricher: Google search -> Google Maps -> get phone/email
    - DedupService: skip already-seen phones
    - Lead.create() -> save to MongoDB
    - Add to WhatsApp outreach queue

### Page Target (current)
pageTarget: 'both' = pages [5, 7, 12, 15] (4 pages per category)
NOT 'all' (10 pages) - pages 8+ often blocked by Amazon.
AmazonScraper stops early after 3 consecutive 0-result pages.

### Enrichment Settings
ENRICH_CAP = 8 sellers per category per platform
ENRICH_BATCH = 3 concurrent

### Key Scraper Files
```
server/src/services/scraper/ScraperOrchestrator.js          <- main pipeline
server/src/services/scraper/scrapers/AmazonScraper.js       <- Amazon (3-pass: search->product->profile)
server/src/services/scraper/scrapers/FlipkartScraper.js
server/src/services/scraper/scrapers/MeeshoScraper.js
server/src/services/scraper/scrapers/ShopsyScraper.js
server/src/services/scraper/enrichment/SellerEnricher.js    <- Google search enrichment
server/src/services/scraper/session/EcomSessionManager.js   <- Amazon/Flipkart cookie sessions
server/src/services/queue/workers/scraper.worker.js         <- BullMQ worker + auto-requeue
```

### Fix Orphaned BullMQ Jobs (after crash/restart)
```bash
docker exec leadgen-platform-redis-1 redis-cli DEL bull:scraper-jobs:active
docker exec leadgen-platform-redis-1 redis-cli DEL bull:scraper-jobs:stalled
```

---

## Frontend Pages

| Route | File | Notes |
|---|---|---|
| / | DashboardPage.jsx | Stats, charts, recent leads |
| /leads | LeadsPage.jsx | All leads table |
| /leads/good | GoodLeadsPage.jsx | good_lead status leads |
| /leads/not-interested | NotInterestedPage.jsx | not_interested leads |
| /leads/processing | ProcessingLeadsPage.jsx | processing leads |
| /scraper | ScraperPage.jsx | Scraper control |
| /outreach | OutreachPage.jsx | Campaign management |
| /whatsapp | WhatsAppPage.jsx | 3-mode WA system (5 tabs) |
| /analytics | AnalyticsPage.jsx | Analytics |
| /campaigns | CampaignsPage.jsx | Campaigns |
| /settings | SettingsPage.jsx | Settings |

### WhatsAppPage Tabs
1. Outreach Mode - 4-button selector (QR/WATI/AiSensy/Off)
2. QR Accounts - manage whatsapp-web.js instances
3. Replies - real-time incoming WA replies
4. Queue - pending/sent/failed counts
5. Message Template - QR mode template editor

---

## Socket.io Events
```
scraper:progress        - { totalNew, totalScraped, totalDuplicates, totalErrors, done }
scraper:completed       - scrape run done
scraper:failed          - scrape run failed
whatsapp:qr             - { instanceId, qr (data URL), status }
whatsapp:ready          - { instanceId, phone }
whatsapp:status         - { instanceId, status }
whatsapp:disconnected   - { instanceId }
whatsapp:message        - { from, body, businessName, leadStatus }
```

---

## Leads API
```
GET    /api/v1/leads               - list (query: status, source, page, limit, sort)
GET    /api/v1/leads/:id           - single lead
PATCH  /api/v1/leads/:id/status    - update status { status: 'good_lead' | ... }
POST   /api/v1/leads/bulk-status   - { status: 'old', newStatus: 'new' }
DELETE /api/v1/leads/:id           - delete
```

---

## Bugs Fixed (for reference)

1. WA template reverting on restart -> waMessageTemplate in AppSettings, setTemplate() persists to DB
2. WA queue not draining -> drain reads whatsappMode from DB, routes to correct provider, runs every 2min
3. WA instance not reconnecting -> restoreOnBoot() checks session files on disk (not DB status)
4. ProcessingLeadsPage no data -> fallback URL was http://localhost:5000, fixed to ''
5. GoodLeads/NotInterested PATCH broken -> wrong endpoint, fixed to PATCH /leads/:id/status
6. WA account banned -> 45-120s random delays, 80/day cap, isRegisteredUser() check
7. Scraper totalNew:0 -> was using 'all' pages (10), pages 8-20 blocked. Fixed: 'both' (4 pages) + early exit
8. Platforms sequential (slow) -> now run 2 platforms in parallel per category
9. whatsapp-web.js sends ack=-1 -> WhatsApp detecting headless Chrome, messages never delivered
10. Chrome SingletonLock survives restart -> added pre-boot rm -f of all lock files in restoreOnBoot()

---

## WHY QR MODE DOES NOT WORK (Important)

whatsapp-web.js uses headless Puppeteer Chrome. WhatsApp detects this and returns ack=-1
on every sendMessage() call — the message is created locally but never transmitted to WA servers.
The WA Web page also self-reloads ("onQRChangedEvent already exists") as anti-bot.
DO NOT try to fix QR mode further — it is a fundamental WhatsApp anti-automation block.

Solution: Chrome Extension (see below).

---

## Chrome Extension — WhatsApp Bulk Sender

Local folder: `extension/` (6 files, load unpacked in Chrome developer mode)

### Architecture
- **background.js** — MV3 service worker. Fetches pending queue from server API, manages
  45-105s anti-ban delays, sends EXECUTE_SEND to content script. Does NOT navigate via URL.
- **content.js** — Runs on web.whatsapp.com. Navigates to each contact using the New Chat
  button (SPA, zero page reloads). Types message, clicks send. Monitors for incoming replies.
- **popup.html/css/js** — Login form + stats (Pending/Sent/Replies/Failed) + Start/Stop button.
- **manifest.json** — MV3, permissions: storage, tabs, scripting, alarms.

### Key Design Decisions
- Navigation: uses WA's New Chat button + search internally (NOT chrome.tabs.update with phone URL).
  chrome.tabs.update causes full page reload → WhatsApp detects automation → restriction/ban.
- Not-on-WhatsApp detection: searches New Chat for the number. If no results appear → NOT_ON_WHATSAPP.
  Also checks body.innerText for exact WA error strings (never uses broad modal selectors).
- On fail (not on WA): lead status → not_interested, queue item → not_on_whatsapp, tries next in 3s.
- On success: lead status → processing, queue item → sent, waits 45-105s before next.
- Reply detection: MutationObserver on #main watching for .message-in elements.

### Backend Extension API (deployed to VPS)
```
GET  /api/v1/extension/pending  - fetch next batch of pending queue items (limit 20)
POST /api/v1/extension/sent     - { queueId } → mark sent, lead → processing
POST /api/v1/extension/failed   - { queueId, notOnWhatsapp } → mark failed/not_on_whatsapp, lead → not_interested
POST /api/v1/extension/reply    - { phone, message } → classify reply, update lead status
GET  /api/v1/extension/stats    - queue counts for popup
```
Route file: `server/src/routes/extension.routes.js`
Registered in: `server/src/routes/index.js` as router.use('/extension', extensionRouter)

### How to Use
1. Platform dashboard → WhatsApp → set mode to **Off** (stops server drain competing)
2. Chrome → chrome://extensions → Developer mode ON → Load unpacked → select `extension/` folder
3. Extension popup → login with platform credentials → click ▶ Start
4. Keep WhatsApp Web open and logged in on same Chrome

### To Reload Extension After Code Changes
chrome://extensions → find "LeadGen WA Sender" → click ↻ refresh icon → close & reopen WA tab

### WhatsAppQueue Model
Added `not_on_whatsapp` to status enum (was missing, caused Mongoose validation errors).
File: `server/src/models/WhatsAppQueue.model.js`

---

## Current Deployment Status
All features deployed and running:
- 3-mode WhatsApp (QR/WATI/AiSensy/Off) with live template/campaign pickers
- Scraper running 24/7 with auto-requeue
- All lead status pages working
- Chrome Extension built and working — primary outreach method (QR mode abandoned)
- Extension backend routes live on VPS

---

## VPS Security (Applied 2026-06-22)

Server was being hammered by 36,000+ SSH brute force attempts/day — was crashing the VPS.

### Fixes Applied (already done, just for reference)
1. **fail2ban installed** — `/etc/fail2ban/jail.local` configured: maxretry=3, bantime=24h, SSH jail active
2. **sshd MaxStartups** tightened to `5:50:10` in `/etc/ssh/sshd_config`
3. **Top 10 attacking IPs** hard-blocked in iptables, rules saved to `/etc/iptables.rules`
4. **iptables restore on boot** — `/etc/network/if-pre-up.d/iptables` script created

### Check security status
```bash
fail2ban-client status sshd        # see banned IPs count
iptables -L INPUT -n | head -15    # see blocked IPs
```

---

## Scraper Bugs Fixed (2026-06-22 — 2026-06-23)

11. **Low leads (1267→838→647→626→663/day)** — two causes:
    - ENRICH_BATCH=3 caused 6 concurrent Chrome tabs → `Target.createTarget timed out` crashes
    - No category shuffle → same first 30 of 1000 categories re-scraped every 4-hour run
    Fixed: ENRICH_BATCH=2 + Fisher-Yates shuffle of all 1000 categories in ScraperOrchestrator.js

12. **1298 zombie Chrome processes** — Docker had Node.js as PID 1, which can't reap orphan children.
    Fixed: `init: true` in docker-compose.yml (uses tini as PID 1) + `--disable-crash-reporter --disable-crashpad` flags in both SellerEnricher.js and BaseScraper.js

13. **SellerEnricher stuck for hours** — `browser.newPage()` throws `Target.createTarget timed out`.
    Bug: `enrichBatch()` finally block calls `_closeBrowser()` which returns early if `_sessionDepth > 0`,
    so the dead browser stays alive and every subsequent batch reuses it forever.
    Fixed: `_newPage()` now calls `_forceCloseBrowser()` immediately when `Target.createTarget` is caught,
    bypassing the session depth guard. File: `server/src/services/scraper/enrichment/SellerEnricher.js`

---

## STOP / RESUME INSTRUCTIONS

### To stop LeadGen (free VPS for another website)
```bash
ssh root@103.118.183.166  # password: 1KkmQAoKO5FM1Jh
cd /opt/leadgen-platform
docker compose down        # stops all 5 containers, keeps data volumes intact
```
Data is safe — MongoDB and Redis volumes persist on disk.

### To resume LeadGen (after your website period)
```bash
ssh root@103.118.183.166
cd /opt/leadgen-platform
git pull                   # if you pushed any local changes to GitHub first

# Fix orphaned BullMQ jobs (always run after a long stop)
docker exec leadgen-platform-redis-1 redis-cli DEL bull:scraper-jobs:active 2>/dev/null || true
docker exec leadgen-platform-redis-1 redis-cli DEL bull:scraper-jobs:stalled 2>/dev/null || true

docker compose up -d       # starts all 5 containers
docker compose logs -f server --tail 50  # watch startup
```

### To check everything is healthy after resume
```bash
docker ps                  # all 5 containers should show Up
docker logs leadgen-platform-server-1 --tail 30  # check for errors
# visit http://103.118.183.166 in browser — login with cruzendev@gmail.com / yashdev@
```

### New laptop — fresh clone and resume
```bash
git clone https://github.com/yash1577711/leadgen-.git leadgen-platform
cd leadgen-platform
# Then SSH to VPS and run the resume steps above
# Code on laptop is just for editing — app runs on VPS in Docker
```

---

## Python SFTP Deploy Helper (use to push single files without full rebuild)
```python
import paramiko
ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('103.118.183.166', 22, 'root', '1KkmQAoKO5FM1Jh', timeout=30)
sftp = ssh.open_sftp()
sftp.put('local/path/file.js', '/opt/leadgen-platform/server/src/.../file.js')
sftp.close()
stdin, stdout, _ = ssh.exec_command('cd /opt/leadgen-platform && docker compose build server && docker compose up -d server')
print(stdout.read().decode())
ssh.close()
```
