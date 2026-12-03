import http from 'node:http';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { connectDb, disconnectDb, ensureIndexes } from '../src/db.js';
import { createStorageService } from '../src/storage/index.js';
import { createRealtimeHub } from '../src/realtime/socket.js';
import { createExpiryScheduler } from '../src/jobs/expiry.js';
import { createApp } from '../src/app.js';
import type { EngineContext } from '../src/services/paymentEngine.js';
import { Photographer } from '../src/models/Photographer.js';
import { Event } from '../src/models/Event.js';
import { Photo } from '../src/models/Photo.js';
import { PayRequest } from '../src/models/PayRequest.js';
import { Transaction } from '../src/models/Transaction.js';
import { InboundEmailLog } from '../src/models/InboundEmailLog.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { TTL_MS } from '../src/services/paymentEngine.js';

function formatIst(ms: number): string {
  const d = new Date(ms + 5.5 * 3600_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)} ${d.slice(11, 19)}`;
}

async function postInboundSigned(
  baseUrl: string,
  secret: string,
  payload: Record<string, unknown>
) {
  const rawBody = JSON.stringify(payload);
  const ts = String(Date.now());
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`)
    .digest('hex');

  const res = await fetch(`${baseUrl}/api/inbound-email`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': ts,
      'x-signature': sig,
    },
    body: rawBody,
  });
  return res.json() as Promise<Record<string, unknown>>;
}

async function runDemo() {
  const config = loadConfig();
  const demoMongo = process.env.DEMO_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/celebrare_demo';
  await connectDb(demoMongo);
  await ensureIndexes();

  await Promise.all([
    Photographer.deleteMany({}),
    Event.deleteMany({}),
    Photo.deleteMany({}),
    PayRequest.deleteMany({}),
    Transaction.deleteMany({}),
    InboundEmailLog.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);

  let fakeNow = Date.now();
  const storage = createStorageService(config);
  const httpServer = http.createServer();
  const realtime = createRealtimeHub(httpServer);
  const expiry = await createExpiryScheduler({ realtime, now: () => fakeNow, enableSweeper: false });
  const engineCtx: EngineContext = {
    allowSimulated: true,
    now: () => fakeNow,
    realtime,
    expiry,
  };

  const app = createApp({ config, storage, engineCtx, disableRateLimit: true });
  httpServer.on('request', app);

  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const addr = httpServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  console.log(`\n=== Celebrare End-to-End 2-Photographer Demo (${baseUrl}) ===\n`);

  // 1. Register two photographers
  const regA = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'asha@demo.in',
      password: 'password123',
      name: 'Asha Mehta',
      studioName: 'Asha Studio',
      upiId: 'asha@okhdfc',
      bankName: 'HDFC',
      bankSenders: ['alerts@hdfcbank.net'],
    }),
  }).then((r) => r.json()) as { token: string; photographer: { id: string; upiId: string; inboundAlias: string } };

  const regB = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'ravi@demo.in',
      password: 'password123',
      name: 'Ravi Kulkarni',
      studioName: 'Ravi Photography',
      upiId: 'ravi@oksbi',
      bankName: 'SBI',
      bankSenders: ['alerts@sbi.co.in'],
    }),
  }).then((r) => r.json()) as { token: string; photographer: { id: string; upiId: string; inboundAlias: string } };

  console.log('1. Registered Photographers:');
  console.log(`   - Asha Studio (${regA.photographer.upiId}, alias ${regA.photographer.inboundAlias})`);
  console.log(`   - Ravi Photography (${regB.photographer.upiId}, alias ${regB.photographer.inboundAlias})`);

  // 2. Create events for both photographers
  const evA = await fetch(`${baseUrl}/api/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${regA.token}` },
    body: JSON.stringify({ title: 'Navratri Night 2026', date: '2026-12-03', location: 'Ahmedabad', defaultPricePaise: 10000 }),
  }).then((r) => r.json()) as { event: { id: string } };

  const evB = await fetch(`${baseUrl}/api/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${regB.token}` },
    body: JSON.stringify({ title: 'Mumbai Marathon 2026', date: '2026-12-03', location: 'Marine Drive', defaultPricePaise: 10000 }),
  }).then((r) => r.json()) as { event: { id: string } };

  // Create sample photos directly in storage/DB for speed in script
  const sampleJpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  await storage.putObject('originals/demo/pA1.jpg', sampleJpg, 'image/jpeg');
  await storage.putObject('originals/demo/pA2.jpg', sampleJpg, 'image/jpeg');
  await storage.putObject('originals/demo/pB1.jpg', sampleJpg, 'image/jpeg');

  const pA1 = await Photo.create({ eventId: evA.event.id, photographerId: regA.photographer.id, title: 'Garba 1', filename: 'garba-1.jpg', pricePaise: 10000, storageKey: 'originals/demo/pA1.jpg', previewKey: 'originals/demo/pA1.jpg' });
  const pA2 = await Photo.create({ eventId: evA.event.id, photographerId: regA.photographer.id, title: 'Garba 2', filename: 'garba-2.jpg', pricePaise: 10000, storageKey: 'originals/demo/pA2.jpg', previewKey: 'originals/demo/pA2.jpg' });
  const pB1 = await Photo.create({ eventId: evB.event.id, photographerId: regB.photographer.id, title: 'Finish Line 1', filename: 'finish-1.jpg', pricePaise: 10000, storageKey: 'originals/demo/pB1.jpg', previewKey: 'originals/demo/pB1.jpg' });

  // 3. Guests create concurrent payment requests (including identical base price)
  const reqA1 = await fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photographerId: regA.photographer.id, eventId: evA.event.id, guestId: 'guest_1', photoIds: [String(pA1._id)] }),
  }).then((r) => r.json()) as { id: string; amountPaise: number; upi: string; qrDataUrl: string };

  const reqA2 = await fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photographerId: regA.photographer.id, eventId: evA.event.id, guestId: 'guest_2', photoIds: [String(pA2._id)] }),
  }).then((r) => r.json()) as { id: string; amountPaise: number };

  const reqB1 = await fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photographerId: regB.photographer.id, eventId: evB.event.id, guestId: 'guest_3', photoIds: [String(pB1._id)] }),
  }).then((r) => r.json()) as { id: string; amountPaise: number };

  assert.notEqual(reqA1.amountPaise, reqA2.amountPaise, 'Same photographer concurrent guests must have unique paise');
  assert.ok(reqA1.qrDataUrl.startsWith('data:image/png;base64,'), 'QR image data URL generated');
  console.log('\n2. Created Concurrent Guest Payment Requests (unique paise tags + QR codes):');
  console.log(`   - Guest 1 (Asha): ${reqA1.id} -> ₹${(reqA1.amountPaise / 100).toFixed(2)}`);
  console.log(`   - Guest 2 (Asha): ${reqA2.id} -> ₹${(reqA2.amountPaise / 100).toFixed(2)}`);
  console.log(`   - Guest 3 (Ravi): ${reqB1.id} -> ₹${(reqB1.amountPaise / 100).toFixed(2)}`);

  // 4. Spoofed / Untrusted email is rejected and does NOT unlock or burn UTR
  const spoofRes = await postInboundSigned(baseUrl, config.inboundSecret, {
    from: 'alerts@hdfcbank.net.phish.io',
    authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=phish.io; dkim=pass header.d=phish.io; dmarc=fail header.from=hdfcbank.net',
    body: `Rs.${(reqA1.amountPaise / 100).toFixed(2)} credited to VPA asha@okhdfc on ${formatIst(fakeNow + 10_000)} IST. UPI Ref No 412345678901.`,
    simulated: true,
  });
  assert.equal(spoofRes.outcome, 'rejected');
  const dlBefore = await fetch(`${baseUrl}/api/download/${reqA1.id}/${pA1._id}`);
  assert.equal(dlBefore.status, 402, 'Spoofed email must not unlock download');
  console.log(`\n3. Spoofed Email Rejected: outcome=${spoofRes.outcome}, reason=${spoofRes.reason}, downloadStatus=${dlBefore.status}`);

  // 5. Genuine HDFC bank email for Guest 1 (Asha) unlocks photo & issues signed download URL
  const okA1 = await postInboundSigned(baseUrl, config.inboundSecret, {
    from: 'alerts@hdfcbank.net',
    to: regA.photographer.inboundAlias,
    authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
    body: `Dear Customer, Rs.${(reqA1.amountPaise / 100).toFixed(2)} is successfully credited to your account **1234 by VPA guest@okaxis on ${formatIst(fakeNow + 15_000)}. Your UPI transaction reference number is 412345678901.`,
    simulated: true,
  });
  assert.equal(okA1.outcome, 'matched');
  const dlAfter = await fetch(`${baseUrl}/api/download/${reqA1.id}/${pA1._id}`).then((r) => r.json()) as { url: string; provider: string };
  assert.ok(dlAfter.url.includes('/api/download/file/'), 'Signed expiring download URL returned');
  const fileResp = await fetch(`${baseUrl}${dlAfter.url}`);
  assert.equal(fileResp.status, 200, 'Signed download URL fetches original file');
  console.log(`\n4. Verified HDFC Email (Guest 1): outcome=${okA1.outcome}, signedDownload=${dlAfter.provider} -> HTTP 200`);

  // 6. Genuine SBI bank email for Guest 3 (Ravi)
  const okB1 = await postInboundSigned(baseUrl, config.inboundSecret, {
    from: 'alerts@sbi.co.in',
    authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@sbi.co.in; dkim=pass header.d=sbi.co.in; dmarc=pass header.from=sbi.co.in',
    body: `Dear SBI User, your A/c X1234-credited by Rs.${(reqB1.amountPaise / 100).toFixed(2)} on ${formatIst(fakeNow + 20_000)} IST transfer from UPI/512345678902/guest3@oksbi to VPA ravi@oksbi`,
    simulated: true,
  });
  assert.equal(okB1.outcome, 'matched');
  console.log(`5. Verified SBI Email (Guest 3 / Ravi): outcome=${okB1.outcome}, requestId=${okB1.requestId}`);

  // 7. Duplicate UTR replay is blocked
  const dupRes = await postInboundSigned(baseUrl, config.inboundSecret, {
    from: 'alerts@hdfcbank.net',
    authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
    body: `[SIMULATED TEST EMAIL] Rs.${(reqA2.amountPaise / 100).toFixed(2)} credited to VPA asha@okhdfc on ${formatIst(fakeNow + 25_000)} IST. UPI Ref No 412345678901.`,
    simulated: true,
  });
  assert.equal(dupRes.outcome, 'duplicate');
  console.log(`6. Duplicate UTR Replay Blocked: outcome=${dupRes.outcome}, reason=${dupRes.reason}`);

  // 8. Payment after 5 minutes goes to Admin Review, then Admin manually approves
  fakeNow += TTL_MS + 15_000;
  const lateRes = await postInboundSigned(baseUrl, config.inboundSecret, {
    from: 'alerts@hdfcbank.net',
    authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
    body: `[SIMULATED TEST EMAIL] Rs.${(reqA2.amountPaise / 100).toFixed(2)} credited to VPA asha@okhdfc on ${formatIst(fakeNow)} IST. UPI Ref No 612345678903.`,
    simulated: true,
  });
  assert.equal(lateRes.outcome, 'review');
  assert.equal(lateRes.reason, 'paid_after_expiry');
  const dlLateLocked = await fetch(`${baseUrl}/api/download/${reqA2.id}/${pA2._id}`);
  assert.equal(dlLateLocked.status, 402, 'Late payment stays locked before admin action');

  const approveRes = await fetch(`${baseUrl}/api/admin/requests/${reqA2.id}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-key': config.adminKey },
    body: JSON.stringify({ note: 'Confirmed late payment with Asha Studio' }),
  }).then((r) => r.json()) as { ok: boolean };
  assert.equal(approveRes.ok, true);
  const dlAfterApprove = await fetch(`${baseUrl}/api/download/${reqA2.id}/${pA2._id}`);
  assert.equal(dlAfterApprove.status, 200);
  console.log(`7. Late Payment (>5 min): routed to review (${lateRes.reason}), stayed locked (402), then Admin approved -> unlocked (200).`);

  console.log('\n=== Demo Passed All Assertions ===\n');

  await expiry.close();
  await realtime.close();
  httpServer.close();
  await disconnectDb();
}

runDemo().catch(async (err) => {
  console.error('Demo failed:', err);
  await disconnectDb();
  process.exit(1);
});

