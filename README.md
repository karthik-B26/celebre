# Celebrare — Direct UPI Event Photo Delivery

Zero-gateway direct UPI payment and instant photo unlock system for event photographers (Navratri, marathons, weddings), powered by **bank transaction email verification via Cloudflare Email Workers**, **MongoDB/Mongoose**, **Socket.IO**, **BullMQ/Redis**, **Cloudflare R2 (or signed local storage)**, and a **React + TypeScript** frontend.

## Quick Start

```bash
# 1. Install dependencies
npm install
cd client && npm install && cd ..

# 2. Seed two photographers (Asha Studio & Ravi Photography), two events, and 8 sample photos
npm run seed

# 3. Build frontend & backend and start server on http://localhost:3000
npm run build
npm start
```

### Demo Credentials
- **Photographer 1 (Asha Studio — HDFC)**: `asha@celebrare.in` / `celebrare123` (`asha@okhdfc`)
- **Photographer 2 (Ravi Photography — SBI)**: `ravi@celebrare.in` / `celebrare123` (`ravi@oksbi`)
- **Admin Console Key**: `dev-admin`

### Scripts
- `npm test` — Run unit, bank-parser, RFC 8601 email-auth security, and MongoDB 20x concurrency race tests
- `npm run demo` — Run scripted end-to-end 2-photographer demo covering happy path, spoofed email rejection, duplicate UTR blocking, late payment (>5 min) review, and admin approve/reject
- `npm run seed` — Populate local MongoDB with 2 photographers, 2 events, and 8 watermarked + full-resolution photos

## Documentation
- [Architecture, Schema & Trade-offs](docs/ARCHITECTURE.md)
- [Setup & Deployment (Cloudflare, R2, MongoDB, Redis)](docs/SETUP_AND_DEPLOYMENT.md)

