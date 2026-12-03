import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectDb, disconnectDb, ensureIndexes } from '../src/db.js';
import { Photographer } from '../src/models/Photographer.js';
import { Event } from '../src/models/Event.js';
import { PayRequest } from '../src/models/PayRequest.js';
import { Transaction } from '../src/models/Transaction.js';
import { InboundEmailLog } from '../src/models/InboundEmailLog.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { hashPassword } from '../src/auth/password.js';
import {
  createPaymentRequest,
  ingestInboundEmail,
  type EngineContext,
} from '../src/services/paymentEngine.js';

const TEST_MONGO = process.env.TEST_CONCURRENCY_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/celebrare_test_concurrency';
const T0 = Date.parse('2026-12-03T12:00:00+05:30');
const ist = (ms: number) => {
  const d = new Date(ms + 5.5 * 3600_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)} ${d.slice(11, 19)}`;
};

const ctx: EngineContext = {
  allowSimulated: true,
  now: () => T0 + 10_000,
  realtime: { emitRequestStatus() {}, emitInboundLogged() {}, async close() {} },
  expiry: { mode: 'memory-fallback', async scheduleExpiry() {}, async sweepExpired() { return 0; }, async close() {} },
};

describe('MongoDB atomic concurrency guarantees', () => {
  beforeAll(async () => {
    await connectDb(TEST_MONGO);
    await ensureIndexes();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  beforeEach(async () => {
    await Promise.all([
      Photographer.deleteMany({}),
      Event.deleteMany({}),
      PayRequest.deleteMany({}),
      Transaction.deleteMany({}),
      InboundEmailLog.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);
  });

  it('20 parallel webhook deliveries with the same UTR produce exactly 1 matched and 19 duplicates', async () => {
    const ph = await Photographer.create({
      email: 'race@test.in',
      passwordHash: hashPassword('secret123'),
      name: 'Race Studio',
      studioName: 'Race Studio',
      upiId: 'race@okhdfc',
      bankName: 'HDFC',
      bankSenders: ['alerts@hdfcbank.net'],
      inboundAlias: 'race@inbound.celebrare.in',
    });
    const ev = await Event.create({
      photographerId: String(ph._id),
      title: 'Concurrency Event',
      slug: 'race-ev',
      date: '2026-12-03',
      defaultPricePaise: 10000,
    });

    const { request } = await createPaymentRequest(ctx, {
      photographerId: String(ph._id),
      eventId: String(ev._id),
      guestId: 'race_guest',
      photoIds: ['p1'],
      basePaise: 10000,
    });

    const amt = (request.amountPaise / 100).toFixed(2);
    const sharedUtr = '777888999000';
    const emailPayload = {
      from: 'alerts@hdfcbank.net',
      authResults:
        'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
      body: `[SIMULATED TEST EMAIL] Rs.${amt} credited to VPA race@okhdfc on ${ist(T0 + 15_000)} IST. UPI Ref No ${sharedUtr}.`,
      receivedAt: T0 + 10_000,
      simulated: true,
    };

    const results = await Promise.all(
      Array.from({ length: 20 }, () => ingestInboundEmail(ctx, emailPayload))
    );

    const matched = results.filter((r) => r.outcome === 'matched');
    const duplicates = results.filter((r) => r.outcome === 'duplicate');

    expect(matched).toHaveLength(1);
    expect(duplicates).toHaveLength(19);
    expect(await Transaction.countDocuments({ utr: sharedUtr })).toBe(1);
    expect(await PayRequest.countDocuments({ utr: sharedUtr, status: 'paid' })).toBe(1);
  });

  it('2 concurrent different UTRs claiming the same PayRequest: only 1 succeeds via atomic findOneAndUpdate', async () => {
    const ph = await Photographer.create({
      email: 'race2@test.in',
      passwordHash: hashPassword('secret123'),
      name: 'Race Studio 2',
      studioName: 'Race Studio 2',
      upiId: 'race2@okhdfc',
      bankName: 'HDFC',
      bankSenders: ['alerts@hdfcbank.net'],
      inboundAlias: 'race2@inbound.celebrare.in',
    });
    const ev = await Event.create({
      photographerId: String(ph._id),
      title: 'Concurrency Event 2',
      slug: 'race-ev-2',
      date: '2026-12-03',
      defaultPricePaise: 10000,
    });

    const { request } = await createPaymentRequest(ctx, {
      photographerId: String(ph._id),
      eventId: String(ev._id),
      guestId: 'race_guest_2',
      photoIds: ['p1'],
      basePaise: 10000,
    });
    const amt = (request.amountPaise / 100).toFixed(2);
    const makeMail = (utr: string) => ({
      from: 'alerts@hdfcbank.net',
      authResults:
        'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net',
      body: `[SIMULATED TEST EMAIL] Rs.${amt} credited to VPA race2@okhdfc on ${ist(T0 + 15_000)} IST. UPI Ref No ${utr}.`,
      receivedAt: T0 + 10_000,
      simulated: true,
    });

    const [rA, rB] = await Promise.all([
      ingestInboundEmail(ctx, makeMail('888111222333')),
      ingestInboundEmail(ctx, makeMail('888111222444')),
    ]);

    const outcomes = [rA.outcome, rB.outcome].sort();
    expect(outcomes).toEqual(['matched', 'review']);
  });
});

