# Celebrare — Setup and Deployment Guide

## 1. Prerequisites
- **Node.js** 20+ (`v26.8.1` verified)
- **MongoDB** 7+ (`mongodb://127.0.0.1:27017/celebrare` locally or MongoDB Atlas in production)
- **Redis** 7+ (optional locally; required in production for distributed BullMQ 5-minute expiry jobs)
- **Cloudflare Account** (Email Routing + Email Worker for inbound bank alerts; R2 bucket for photo storage)

---

## 2. Environment Variables

Copy `.env.example` to `.env` and configure:

| Variable | Description | Default / Example |
|---|---|---|
| `PORT` | HTTP/Socket.IO port | `3000` |
| `NODE_ENV` | `development` or `production` | `development` |
| `MONGODB_URI` | MongoDB connection string | `mongodb://127.0.0.1:27017/celebrare` |
| `REDIS_URL` | Redis URL for BullMQ expiry worker (`redis://...`) | Blank (uses in-process fallback locally) |
| `JWT_SECRET` | Secret for signing photographer session JWTs | Strong random 32+ char secret |
| `DOWNLOAD_SECRET` | Secret for HMAC-signed local download URLs (when R2 is off) | Strong random 32+ char secret |
| `INBOUND_SECRET` | Shared HMAC-SHA256 secret between Cloudflare Email Worker & API | Strong random 32+ char secret |
| `ADMIN_KEY` | Admin console access key (`x-admin-key`) | Strong admin passphrase |
| `ALLOW_SIMULATED` | Allow `[SIMULATED]` emails & demo simulator UI | `true` in dev, **`false` in production** |
| `TRUSTED_AUTHSERV_ID` | Expected `Authentication-Results` authserv-id (e.g. `mx.cloudflare.net`) | Optional in dev; set `mx.cloudflare.net` in prod |
| `INBOUND_ALIAS_DOMAIN` | Domain used to mint per-photographer routing aliases | `inbound.celebrare.in` |
| `R2_ACCOUNT_ID` | Cloudflare R2 Account ID | Optional locally |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 S3 Access Key ID | Optional locally |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 S3 Secret Access Key | Optional locally |
| `R2_BUCKET_NAME` | Cloudflare R2 bucket name | `celebrare-photos` |

---

## 3. Local Quick Start

```bash
# 1. Install backend and frontend dependencies
npm install
cd client && npm install && cd ..

# 2. Seed two photographers (Asha Studio & Ravi Photography), two events, and 8 sample photos
npm run seed

# 3. Build frontend & run full-stack server on http://localhost:3000
npm run build
npm start
```

For hot-reload development:
```bash
# Terminal 1: Backend API + Socket.IO (:3000)
npm run dev

# Terminal 2: Vite React frontend (:5173, proxies /api and /socket.io to :3000)
npm run dev:client
```

Run tests & scripted 2-photographer E2E demo:
```bash
npm test
npm run demo
```

---

## 4. Cloudflare Email Routing + Worker Setup (Production)

1. **Enable Email Routing** on your domain (e.g., `inbound.celebrare.in`) in the Cloudflare Dashboard -> **Email** -> **Email Routing**.
2. Cloudflare automatically configures MX and TXT (SPF) records for `inbound.celebrare.in`.
3. Create an **Email Worker** using `worker.js` at the root of this repo:
   - Set Worker secrets/vars:
     - `API_URL`: `https://api.celebrare.in`
     - `INBOUND_SECRET`: exact match of your server's `INBOUND_SECRET`
4. Add a **Catch-all rule** (or per-photographer address rules like `asha@inbound.celebrare.in`) -> **Send to a Worker** -> select `celebrare-email-worker`.
5. **Photographer Onboarding**:
   - Have the photographer configure their bank's alert email (or a direct bank-alert forwarding rule without modifying sender headers—see `docs/ARCHITECTURE.md` on why direct bank delivery to the Cloudflare alias is strongly preferred over Gmail auto-forwarding).
   - Add their bank's alert sender email (e.g. `alerts@hdfcbank.net`) in the Photographer Studio dashboard.

---

## 5. Cloudflare R2 Photo Storage Setup (Production)

1. Create an R2 bucket (`celebrare-photos`) in Cloudflare Dashboard.
2. Create an R2 API Token with **Object Read & Write** permissions on that bucket.
3. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` in `.env`.
4. Originals are stored under `originals/<eventId>/<photoId>.jpg` and served strictly via 300-second presigned `GetObjectCommand` URLs (`ResponseContentDisposition: attachment`) only after payment is verified.
5. Watermarked previews are stored under `previews/<eventId>/<photoId>.jpg` and served via `/api/events/preview/:photoId`.

---

## 6. MongoDB & Redis Production Notes

- **MongoDB Indexes**: `ensureIndexes()` runs on startup and creates:
  - `transactions.utr` (`unique: true`) — prevents any UTR from ever being processed twice.
  - `payrequests.utr` (`unique: true, sparse: true`) — prevents two payment requests from claiming the same UTR.
  - `payrequests.{photographerId, status, amountPaise}` — fast paise-slot allocation and inbound lookup.
- **Redis / BullMQ**:
  - When `REDIS_URL` is configured, each `PayRequest` schedules a delayed BullMQ job (`delay = 5 * 60_000`) to transition `pending -> expired` and push a real-time `request:status` Socket.IO event to the guest.
  - If Redis is unavailable locally, Celebrare automatically falls back to an in-process timer + 5-second MongoDB sweeper.

