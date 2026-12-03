import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectDb, disconnectDb, ensureIndexes } from '../src/db.js';
import { Photographer } from '../src/models/Photographer.js';
import { Event } from '../src/models/Event.js';
import { Photo } from '../src/models/Photo.js';
import { PayRequest } from '../src/models/PayRequest.js';
import { Transaction } from '../src/models/Transaction.js';
import { InboundEmailLog } from '../src/models/InboundEmailLog.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { hashPassword } from '../src/auth/password.js';
import { parseBankEmail } from '../src/parsers/index.js';
import { verifySenderAuthenticity } from '../src/security/emailAuth.js';
import {
  createPaymentRequest,
  ingestInboundEmail,
  computeEffectiveStatus,
  canDownloadPhoto,
  adminApproveRequest,
  adminRejectRequest,
  TTL_MS,
  type EngineContext,
} from '../src/services/paymentEngine.js';
import type { RealtimeHub } from '../src/realtime/socket.js';
import type { ExpiryScheduler } from '../src/jobs/expiry.js';

const TEST_MONGO = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/celebrare_test';
const T0 = Date.parse('2026-12-03T12:00:00+05:30');
let now = T0;

const ist = (ms: number) => {
  const d = new Date(ms + 5.5 * 3600_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)} ${d.slice(11, 19)}`;
};

const emittedEvents: Array<{ requestId: string; status: string }> = [];

const mockRealtime: RealtimeHub = {
  emitRequestStatus(payload) {
    emittedEvents.push({ requestId: payload.requestId, status: payload.status });
  },
  emitInboundLogged() {},
  async close() {},
};

const scheduledJobs: Array<{ requestId: string; delayMs: number }> = [];
const mockExpiry: ExpiryScheduler = {
  mode: 'memory-fallback',
  async scheduleExpiry(requestId, delayMs) {
    scheduledJobs.push({ requestId, delayMs });
  },
  async sweepExpired() {
    return 0;
  },
  async close() {},
};

const ctx: EngineContext = {
  allowSimulated: true,
  now: () => now,
  realtime: mockRealtime,
  expiry: mockExpiry,
};

let phAId = '';
let phBId = '';
let evAId = '';

const mail = (vpa: string, paise: number, utr: string, paidAt: number, over: Record<string, unknown> = {}) => ({
  from: 'alerts@hdfcbank.net',
  authResults:
    'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
  receivedAt: paidAt + 5000,
  simulated: true,
  body: `[SIMULATED TEST EMAIL] Rs.${(paise / 100).toFixed(2)} credited to VPA ${vpa} on ${ist(paidAt)} IST. UPI Ref No ${utr}.`,
  ...over,
});

beforeAll(async () => {
  await connectDb(TEST_MONGO);
  await ensureIndexes();
});

afterAll(async () => {
  await disconnectDb();
});

beforeEach(async () => {
  now = T0;
  emittedEvents.length = 0;
  scheduledJobs.length = 0;
  await Promise.all([
    Photographer.deleteMany({}),
    Event.deleteMany({}),
    Photo.deleteMany({}),
    PayRequest.deleteMany({}),
    Transaction.deleteMany({}),
    InboundEmailLog.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);

  const phA = await Photographer.create({
    email: 'asha@test.in',
    passwordHash: hashPassword('secret123'),
    name: 'Asha',
    studioName: 'Asha Studio',
    upiId: 'asha@okhdfc',
    bankName: 'HDFC',
    bankSenders: ['alerts@hdfcbank.net'],
    inboundAlias: 'asha@inbound.celebrare.in',
  });
  const phB = await Photographer.create({
    email: 'ravi@test.in',
    passwordHash: hashPassword('secret123'),
    name: 'Ravi',
    studioName: 'Ravi Photography',
    upiId: 'ravi@oksbi',
    bankName: 'SBI',
    bankSenders: ['alerts@hdfcbank.net', 'alerts@sbi.co.in'],
    inboundAlias: 'ravi@inbound.celebrare.in',
  });
  phAId = String(phA._id);
  phBId = String(phB._id);

  const evA = await Event.create({
    photographerId: phAId,
    title: 'Navratri 2026',
    slug: 'navratri-test',
    date: '2026-12-03',
    defaultPricePaise: 10000,
  });
  evAId = String(evA._id);
});

describe('celebrare bank parsers & email authentication security', () => {
  it('parses HDFC, SBI, ICICI, Axis, and Kotak real bank alert formats (including HTML)', () => {
    const baseCtx = { from: 'alerts@hdfcbank.net', receivedAt: T0 + 10_000 };

    const hdfc = parseBankEmail(
      '<p>Dear Customer, Rs.120.07 is successfully credited to your account **1234 by VPA guest@okaxis on 03-12-2026 at 12:05:00. Your UPI transaction reference number is 412345678901.</p>',
      baseCtx
    );
    expect(hdfc).toMatchObject({ amountPaise: 12007, utr: '412345678901', vpa: undefined, bankFormat: 'HDFC' });

    const sbi = parseBankEmail(
      'Dear SBI User, your A/c X1234-credited by Rs.120.07 on 03Dec26 at 12:05:00 transfer from UPI/412345678902/guest@okicici to VPA ravi@oksbi',
      { from: 'alerts@sbi.co.in', receivedAt: T0 + 10_000 }
    );
    expect(sbi).toMatchObject({ amountPaise: 12007, utr: '412345678902', vpa: 'ravi@oksbi', bankFormat: 'SBI' });

    const icici = parseBankEmail(
      'Dear Customer, Acct XX123 is credited with INR 120.07 on 03-Dec-2026 12:05:00 IST from VPA guest@ybl to VPA studio@icici. UPI Ref 412345678903.',
      { from: 'alerts@icicibank.com', receivedAt: T0 + 10_000 }
    );
    expect(icici).toMatchObject({ amountPaise: 12007, utr: '412345678903', vpa: 'studio@icici', bankFormat: 'ICICI' });

    const axis = parseBankEmail(
      'INR 120.07 credited to A/c no. XX1234 on 03-12-2026 12:05:00 IST via UPI/P2M/412345678904/guest@okaxis.',
      { from: 'alerts@axisbank.com', receivedAt: T0 + 10_000 }
    );
    expect(axis).toMatchObject({ amountPaise: 12007, utr: '412345678904', bankFormat: 'AXIS' });

    const kotak = parseBankEmail(
      'Received Rs.120.07 in your Kotak Bank A/c XX1234 on 03-12-2026 12:05:00 IST via UPI. UPI Ref: 412345678905.',
      { from: 'alerts@kotak.com', receivedAt: T0 + 10_000 }
    );
    expect(kotak).toMatchObject({ amountPaise: 12007, utr: '412345678905', bankFormat: 'KOTAK' });
  });

  it('blocks Authentication-Results spoofs, comment injection, and subdomain lookalikes', () => {
    const allowed = ['alerts@hdfcbank.net'];
    const base = { from: 'alerts@hdfcbank.net', body: 'test', receivedAt: T0 };

    // Comment injection attack: fake spf=pass inside comment while actual spf=fail
    expect(
      verifySenderAuthenticity(
        { ...base, authResults: 'mx.cloudflare.net; spf=fail (spf=pass header.from=hdfcbank.net); dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net' },
        allowed
      )
    ).toBe('spf_not_pass');

    // Attacker passes SPF/DKIM/DMARC for attacker-hdfcbank.net or hdfcbank.net.phish.io
    expect(
      verifySenderAuthenticity(
        { ...base, authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=hdfcbank.net.phish.io; dkim=pass header.d=hdfcbank.net.phish.io; dmarc=pass header.from=hdfcbank.net.phish.io' },
        allowed
      )
    ).toBe('dmarc_domain_mismatch');

    // Display-name spoofing
    expect(
      verifySenderAuthenticity(
        { ...base, from: 'alerts@hdfcbank.net <evil@attacker.com>', authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=attacker.com; dkim=pass header.d=attacker.com; dmarc=pass header.from=attacker.com' },
        allowed
      )
    ).toBe('sender_not_allowlisted');

    // Valid Cloudflare Authentication-Results passes
    expect(
      verifySenderAuthenticity(
        { ...base, authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net' },
        allowed,
        { trustedAuthservId: 'mx.cloudflare.net' }
      )
    ).toBeNull();
  });
});

describe('celebrare MongoDB payment engine', () => {
  it('generates QR code, schedules expiry, and unlocks only purchased photos on verified payment', async () => {
    const { request, qrDataUrl, upi } = await createPaymentRequest(ctx, {
      photographerId: phAId,
      eventId: evAId,
      guestId: 'g1',
      photoIds: ['p1', 'p2'],
      basePaise: 10000,
    });
    const rid = String(request._id);
    expect(qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(upi).toContain('pa=asha%40okhdfc');
    expect(scheduledJobs).toHaveLength(1);
    expect(await canDownloadPhoto(rid, 'p1')).toBe(false);

    const res = await ingestInboundEmail(ctx, mail('asha@okhdfc', request.amountPaise, '111111111111', T0 + 60_000));
    expect(res.outcome).toBe('matched');
    expect(await canDownloadPhoto(rid, 'p1')).toBe(true);
    expect(await canDownloadPhoto(rid, 'p9')).toBe(false);
    expect(emittedEvents.some((e) => e.requestId === rid && e.status === 'paid')).toBe(true);
  });

  it('routes masked-account bank emails via Cloudflare per-photographer To: alias', async () => {
    const { request } = await createPaymentRequest(ctx, {
      photographerId: phAId,
      eventId: evAId,
      guestId: 'g_alias',
      photoIds: ['p1'],
      basePaise: 10000,
    });
    const amtStr = (request.amountPaise / 100).toFixed(2);
    const res = await ingestInboundEmail(ctx, {
      from: 'alerts@hdfcbank.net',
      to: 'asha@inbound.celebrare.in',
      authResults: 'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
      body: `Dear Customer, Rs.${amtStr} is successfully credited to your account **1234 by VPA guest@okaxis on ${ist(T0 + 30_000)}. Your UPI transaction reference number is 499999999901.`,
      receivedAt: T0 + 35_000,
      simulated: true,
    });
    expect(res.outcome).toBe('matched');
    expect(await canDownloadPhoto(String(request._id), 'p1')).toBe(true);
  });

  it('blocks simulated emails in production mode and duplicate UTRs', async () => {
    const { request: r1 } = await createPaymentRequest(ctx, {
      photographerId: phAId,
      eventId: evAId,
      guestId: 'g1',
      photoIds: ['p1'],
      basePaise: 10000,
    });
    const { request: r2 } = await createPaymentRequest(ctx, {
      photographerId: phAId,
      eventId: evAId,
      guestId: 'g2',
      photoIds: ['p2'],
      basePaise: 10000,
    });

    const prodRes = await ingestInboundEmail(
      { ...ctx, allowSimulated: false },
      mail('asha@okhdfc', r1.amountPaise, '333333333333', T0 + 1000)
    );
    expect(prodRes.reason).toBe('simulated_not_allowed');

    expect((await ingestInboundEmail(ctx, mail('asha@okhdfc', r1.amountPaise, '444444444444', T0 + 1000))).outcome).toBe('matched');
    expect((await ingestInboundEmail(ctx, mail('asha@okhdfc', r1.amountPaise, '444444444444', T0 + 1000))).outcome).toBe('duplicate');
    expect((await ingestInboundEmail(ctx, mail('asha@okhdfc', r2.amountPaise, '444444444444', T0 + 2000))).outcome).toBe('duplicate');
    expect(await canDownloadPhoto(String(r2._id), 'p2')).toBe(false);
  });

  it('handles late payment after 5 minutes via review queue + admin manual approve/reject', async () => {
    const { request: r1 } = await createPaymentRequest(ctx, {
      photographerId: phAId,
      eventId: evAId,
      guestId: 'g_late',
      photoIds: ['p1'],
      basePaise: 10000,
    });
    const rid = String(r1._id);

    now = T0 + TTL_MS + 1;
    expect(computeEffectiveStatus(r1, now)).toBe('expired');

    const lateRes = await ingestInboundEmail(
      ctx,
      mail('asha@okhdfc', r1.amountPaise, '666666666666', T0 + TTL_MS + 30_000)
    );
    expect(lateRes).toMatchObject({ outcome: 'review', reason: 'paid_after_expiry' });
    expect(await canDownloadPhoto(rid, 'p1')).toBe(false);

    // Admin manually approves late payment after confirming with photographer
    await adminApproveRequest(ctx, { requestId: rid, adminId: 'admin_1', note: 'Verified late credit' });
    expect(await canDownloadPhoto(rid, 'p1')).toBe(true);

    // Second request rejected by admin stays locked
    const { request: r2 } = await createPaymentRequest(ctx, {
      photographerId: phBId,
      eventId: evAId,
      guestId: 'g_rej',
      photoIds: ['p2'],
      basePaise: 10000,
    });
    await adminRejectRequest(ctx, { requestId: String(r2._id), adminId: 'admin_1', note: 'Fraud suspicion' });
    const refreshed = await PayRequest.findById(r2._id);
    expect(refreshed?.status).toBe('rejected');
    expect(await canDownloadPhoto(String(r2._id), 'p2')).toBe(false);
  });

  it('keeps concurrent guests with identical base price and two photographers separate', async () => {
    const a1 = (await createPaymentRequest(ctx, { photographerId: phAId, eventId: evAId, guestId: 'g1', photoIds: ['p1'], basePaise: 10000 })).request;
    const a2 = (await createPaymentRequest(ctx, { photographerId: phAId, eventId: evAId, guestId: 'g2', photoIds: ['p2'], basePaise: 10000 })).request;
    const b1 = (await createPaymentRequest(ctx, { photographerId: phBId, eventId: evAId, guestId: 'g3', photoIds: ['p3'], basePaise: 10000 })).request;

    expect(a1.amountPaise).not.toBe(a2.amountPaise);
    expect(a1.amountPaise).toBe(b1.amountPaise); // different photographers may share 100.01

    await ingestInboundEmail(ctx, mail('ravi@oksbi', b1.amountPaise, '999999999991', T0 + 1000));
    expect(await canDownloadPhoto(String(b1._id), 'p3')).toBe(true);
    expect(await canDownloadPhoto(String(a1._id), 'p1')).toBe(false);

    await ingestInboundEmail(ctx, mail('asha@okhdfc', a2.amountPaise, '999999999992', T0 + 1000));
    expect(await canDownloadPhoto(String(a2._id), 'p2')).toBe(true);
    expect(await canDownloadPhoto(String(a1._id), 'p1')).toBe(false);
  });
});
