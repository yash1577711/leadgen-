# LeadGen Platform

Live at: **http://103.118.183.166**  
Login: `cruzendev@gmail.com` / `Admin@123`

---

## VPS Management

```bash
# SSH in
ssh root@103.118.183.166

# Go to project
cd /opt/leadgen-platform

# All compose commands need these flags:
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
```

---

## Containers

```bash
# Status
$COMPOSE ps

# Watch all logs live
$COMPOSE logs -f

# Watch one service
$COMPOSE logs -f server

# Restart one service
$COMPOSE restart server

# Full restart
$COMPOSE up -d
```

---

## Updates (after code changes)

```bash
# Rebuild and redeploy server + client
$COMPOSE build server client
$COMPOSE up -d server client --no-build
```

---

## Database

```bash
# Open MongoDB shell
docker exec -it leadgen-platform-mongodb-1 mongosh \
  "mongodb://admin:ehEOdSumCa7cYh45iQY1zsF7Ic-Dv6zd@localhost:27017/leadgen?authSource=admin"

# Count leads
db.leads.countDocuments()

# Open Redis CLI
docker exec -it leadgen-platform-redis-1 redis-cli -a shL_lOWj3GrA76urFTj9x_DhlYiyQIKN
```

---

## Scraper

- Runs automatically at **2 AM IST** every day
- Dashboard → Scraper → toggle platforms ON → click Start (no categories needed, 33 built-in)
- Custom keywords override the defaults if typed in

---

## Outreach

- WhatsApp: Wati.io, template `default_welcome` (APPROVED)
- Email: Gmail SMTP via `yk1577711@gmail.com`
- SMS: Twilio
- Dashboard → Outreach → Bulk Outreach → pick scope → Start

---

## Reboot Recovery

Auto-starts on reboot — no action needed. Docker daemon is system-enabled and all containers have `restart: unless-stopped`.

---

## Security TODOs

```bash
# Rotate root password
passwd root

# Add your SSH public key (then disable password auth)
echo "YOUR_PUBLIC_KEY" >> ~/.ssh/authorized_keys
```
