import QRCode from 'qrcode';
import { Photographer } from '../models/Photographer.js';
import { PayRequest, type IPayRequest } from '../models/PayRequest.js';
import { Transaction } from '../models/Transaction.js';
import { InboundEmailLog } from '../models/InboundEmailLog.js';
import { parseBankEmail } from '../parsers/index.js';
import { extractEmailAddress, verifySenderAuthenticity, type InboundEmailInput } from '../security/emailAuth.js';
import { recordAudit } from '../security/audit.js';
import type { RealtimeHub } from '../realtime/socket.js';
import type { ExpiryScheduler } from '../jobs/expiry.js';

export const TTL_MS = 5 * 60_000;
export const LATE_REVIEW_WINDOW_MS = 24 * 3600_000;

export interface EngineContext {
  allowSimulated: boolean;
  trustedAuthservId?: string;
  now: () => number;
  realtime: RealtimeHub;
  expiry: ExpiryScheduler;
}

export function computeEffectiveStatus(req: Pick<IPayRequest, 'status' | 'expiresAt'>, now: number): string {
  return req.status === 'pending' && now > req.expiresAt ? 'expired' : req.status;
}

export async function createPaymentRequest(
  ctx: EngineContext,
  input: {
    photographerId: string;
    eventId: string;
    guestId: string;
    photoIds: string[];
    basePaise: number;
  }
) {
  const photographer = await Photographer.findById(input.photographerId);
  if (!photographer) throw new Error('unknown photographer');
  if (!input.photoIds.length || input.basePaise <= 0) throw new Error('invalid request');

  const now = ctx.now();

  // Retry loop protects against concurrent identical paise allocation across parallel requests
  for (let attempt = 0; attempt < 5; attempt++) {
    const liveReqs = await PayRequest.find({
      photographerId: String(photographer._id),
      status: 'pending',
      expiresAt: { $gt: now },
    }).select('amountPaise');

    const liveAmounts = new Set(liveReqs.map((r) => r.amountPaise));
    let amountPaise = 0;
    for (let suffix = 1; suffix <= 99; suffix++) {
      const candidate = input.basePaise + suffix;
      if (!liveAmounts.has(candidate)) {
        amountPaise = candidate;
        break;
      }
    }
    if (!amountPaise) {
      throw new Error('busy: all 99 concurrent paise slots for this base price are active, retry shortly');
    }

    const doc = new PayRequest({
      photographerId: String(photographer._id),
      eventId: input.eventId,
      guestId: input.guestId,
      photoIds: input.photoIds,
      basePaise: input.basePaise,
      amountPaise,
      createdAt: now,
      expiresAt: now + TTL_MS,
      status: 'pending',
      upiUri: 'pending',
      qrDataUrl: 'pending',
    });

    const reqId = String(doc._id);
    const upiUri = `upi://pay?pa=${encodeURIComponent(photographer.upiId)}&pn=${encodeURIComponent(
      photographer.studioName || photographer.name
    )}&am=${(amountPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Celebrare ${reqId}`)}`;

    const qrDataUrl = await QRCode.toDataURL(upiUri, {
      width: 280,
      margin: 2,
      color: { dark: '#1A1A1A', light: '#FFFFFF' },
    });

    doc.upiUri = upiUri;
    doc.qrDataUrl = qrDataUrl;
    await doc.save();

    await ctx.expiry.scheduleExpiry(reqId, TTL_MS);

    await recordAudit({
      actorType: 'guest',
      actorId: input.guestId,
      action: 'request_created',
      targetType: 'PayRequest',
      targetId: reqId,
      details: {
        photographerId: String(photographer._id),
        eventId: input.eventId,
        basePaise: input.basePaise,
        amountPaise,
        photoCount: input.photoIds.length,
      },
    });

    return { request: doc, upi: upiUri, qrDataUrl };
  }

  throw new Error('Could not allocate unique paise amount');
}

export type IngestOutcome = 'matched' | 'duplicate' | 'rejected' | 'review';

export interface IngestResult {
  outcome: IngestOutcome;
  reason?: string;
  requestId?: string;
  utr?: string;
  bankFormat?: string;
}

async function resolvePhotographerForEmail(
  parsedVpa: string | undefined,
  email: InboundEmailInput
) {
  if (parsedVpa) {
    const byVpa = await Photographer.findOne({ upiId: parsedVpa.toLowerCase() });
    if (byVpa) return byVpa;
  }
  // Fallback when bank email omits recipient VPA (e.g. HDFC/ICICI masked account alerts):
  // match per-photographer Cloudflare inbound alias in `To:`
  if (email.to) {
    const toAddr = extractEmailAddress(email.to);
    if (toAddr) {
      const byAlias = await Photographer.findOne({ inboundAlias: toAddr });
      if (byAlias) return byAlias;
    }
  }
  return null;
}

export async function ingestInboundEmail(
  ctx: EngineContext,
  email: InboundEmailInput
): Promise<IngestResult> {
  const logEmail = async (fields: {
    outcome: IngestOutcome;
    reason?: string;
    parsedBank?: string;
    parsedUtr?: string;
    parsedAmountPaise?: number;
    parsedVpa?: string;
    photographerId?: string;
    requestId?: string;
  }) => {
    const entry = await InboundEmailLog.create({
      from: email.from,
      to: email.to,
      subject: email.subject,
      authResults: email.authResults,
      bodySnippet: email.body.slice(0, 500),
      parsedBank: fields.parsedBank,
      parsedUtr: fields.parsedUtr,
      parsedAmountPaise: fields.parsedAmountPaise,
      parsedVpa: fields.parsedVpa,
      outcome: fields.outcome,
      reason: fields.reason,
      photographerId: fields.photographerId,
      requestId: fields.requestId,
      simulated: Boolean(email.simulated),
      receivedAt: email.receivedAt,
    });
    ctx.realtime.emitInboundLogged(entry.toObject());
  };

  if (email.simulated && !ctx.allowSimulated) {
    await logEmail({ outcome: 'rejected', reason: 'simulated_not_allowed' });
    return { outcome: 'rejected', reason: 'simulated_not_allowed' };
  }

  const parsed = parseBankEmail(email.body, {
    from: email.from,
    to: email.to,
    emailDate: email.emailDate,
    receivedAt: email.receivedAt,
  });

  if (!parsed) {
    await logEmail({ outcome: 'rejected', reason: 'unparseable' });
    return { outcome: 'rejected', reason: 'unparseable' };
  }

  const photographer = await resolvePhotographerForEmail(parsed.vpa, email);
  if (!photographer) {
    await logEmail({
      outcome: 'rejected',
      reason: 'unknown_recipient_vpa',
      parsedBank: parsed.bankFormat,
      parsedUtr: parsed.utr,
      parsedAmountPaise: parsed.amountPaise,
      parsedVpa: parsed.vpa,
    });
    return { outcome: 'rejected', reason: 'unknown_recipient_vpa', utr: parsed.utr };
  }

  const photographerId = String(photographer._id);
  const authError = verifySenderAuthenticity(email, photographer.bankSenders, {
    trustedAuthservId: ctx.trustedAuthservId,
  });
  if (authError) {
    // IMPORTANT: Do NOT record in Transaction table so an attacker cannot burn a real UTR!
    await logEmail({
      outcome: 'rejected',
      reason: authError,
      parsedBank: parsed.bankFormat,
      parsedUtr: parsed.utr,
      parsedAmountPaise: parsed.amountPaise,
      parsedVpa: parsed.vpa,
      photographerId,
    });
    await recordAudit({
      actorType: 'webhook',
      actorId: email.from,
      action: 'inbound_email_rejected',
      targetType: 'Photographer',
      targetId: photographerId,
      details: { reason: authError, utr: parsed.utr, from: email.from },
    });
    return { outcome: 'rejected', reason: authError, utr: parsed.utr, bankFormat: parsed.bankFormat };
  }

  // Atomic UTR uniqueness guard via MongoDB unique index on Transaction.utr
  try {
    await Transaction.create({
      utr: parsed.utr,
      photographerId,
      amountPaise: parsed.amountPaise,
      vpa: parsed.vpa ?? photographer.upiId,
      paidAt: parsed.paidAt,
      receivedAt: email.receivedAt,
      outcome: 'processing',
      bankFormat: parsed.bankFormat,
      simulated: Boolean(email.simulated),
      from: email.from,
      to: email.to,
    });
  } catch (err: unknown) {
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      await logEmail({
        outcome: 'duplicate',
        reason: 'utr_already_seen',
        parsedBank: parsed.bankFormat,
        parsedUtr: parsed.utr,
        parsedAmountPaise: parsed.amountPaise,
        parsedVpa: parsed.vpa,
        photographerId,
      });
      return {
        outcome: 'duplicate',
        reason: 'utr_already_seen',
        utr: parsed.utr,
        bankFormat: parsed.bankFormat,
      };
    }
    throw err;
  }

  const finalize = async (outcome: IngestOutcome, reason?: string, requestId?: string) => {
    await Transaction.updateOne(
      { utr: parsed.utr },
      { $set: { outcome, reason, requestId } }
    );
    await logEmail({
      outcome,
      reason,
      parsedBank: parsed.bankFormat,
      parsedUtr: parsed.utr,
      parsedAmountPaise: parsed.amountPaise,
      parsedVpa: parsed.vpa,
      photographerId,
      requestId,
    });
    return { outcome, reason, requestId, utr: parsed.utr, bankFormat: parsed.bankFormat };
  };

  // Look up unpaid requests for this photographer matching exact paise amount
  const candidates = await PayRequest.find({
    photographerId,
    amountPaise: parsed.amountPaise,
    status: { $ne: 'paid' },
  });

  // Judge strictly by actual bank payment timestamp, not email arrival timestamp
  const inWindow = candidates.filter(
    (r) => parsed.paidAt >= r.createdAt && parsed.paidAt <= r.expiresAt
  );

  if (inWindow.length === 1) {
    const target = inWindow[0];
    const reqId = String(target._id);
    if (target.status === 'review') {
      return finalize('review', 'request_under_review', reqId);
    }

    // Atomic compare-and-set claim: only unpaid & unclaimed request transitions to paid
    const claimed = await PayRequest.findOneAndUpdate(
      {
        _id: target._id,
        status: { $in: ['pending', 'expired'] },
        utr: { $exists: false },
      },
      { $set: { status: 'paid', utr: parsed.utr } },
      { new: true }
    );

    if (!claimed) {
      return finalize('review', 'claim_failed', reqId);
    }

    const reason = email.receivedAt > claimed.expiresAt ? 'late_email_on_time_payment' : undefined;

    ctx.realtime.emitRequestStatus({
      requestId: reqId,
      photographerId,
      status: 'paid',
      utr: parsed.utr,
      unlocked: claimed.photoIds,
      reason,
      expiresAt: claimed.expiresAt,
    });

    await recordAudit({
      actorType: 'system',
      actorId: 'payment-engine',
      action: 'payment_matched',
      targetType: 'PayRequest',
      targetId: reqId,
      details: { utr: parsed.utr, amountPaise: parsed.amountPaise, reason },
    });

    return finalize('matched', reason, reqId);
  }

  if (inWindow.length > 1) {
    await PayRequest.updateMany(
      { _id: { $in: inWindow.map((r) => r._id) } },
      { $set: { status: 'review', reviewReason: 'ambiguous_multiple_requests' } }
    );
    for (const r of inWindow) {
      ctx.realtime.emitRequestStatus({
        requestId: String(r._id),
        photographerId,
        status: 'review',
        reason: 'ambiguous_multiple_requests',
        expiresAt: r.expiresAt,
      });
    }
    return finalize('review', 'ambiguous_multiple_requests');
  }

  const lateMatch = candidates.find(
    (r) => parsed.paidAt > r.expiresAt && parsed.paidAt - r.expiresAt < LATE_REVIEW_WINDOW_MS
  );
  if (lateMatch) {
    const lateId = String(lateMatch._id);
    // Move expired/pending request to review so admin sees it clearly, WITHOUT unlocking photos
    await PayRequest.updateOne(
      { _id: lateMatch._id, status: { $in: ['pending', 'expired'] } },
      { $set: { status: 'review', reviewReason: 'paid_after_expiry' } }
    );
    ctx.realtime.emitRequestStatus({
      requestId: lateId,
      photographerId,
      status: 'review',
      reason: 'paid_after_expiry',
      expiresAt: lateMatch.expiresAt,
    });
    return finalize('review', 'paid_after_expiry', lateId);
  }

  return finalize('review', 'no_matching_request');
}

export async function canDownloadPhoto(requestId: string, photoId: string): Promise<boolean> {
  const req = await PayRequest.findById(requestId);
  if (!req) return false;
  return req.status === 'paid' && Boolean(req.utr) && req.photoIds.includes(photoId);
}

export async function adminApproveRequest(
  ctx: EngineContext,
  params: { requestId: string; utr?: string; adminId: string; note?: string }
) {
  const req = await PayRequest.findById(params.requestId);
  if (!req) throw new Error('Request not found');
  if (req.status === 'paid') throw new Error('Request already paid');

  let utrToLink = params.utr?.trim();
  if (!utrToLink) {
    const txn = await Transaction.findOne({ requestId: String(req._id), outcome: 'review' });
    utrToLink = txn?.utr;
  }
  if (!utrToLink) {
    throw new Error('A UTR must be specified or linked from a review transaction');
  }

  const txn = await Transaction.findOne({ utr: utrToLink });
  if (!txn) throw new Error(`Transaction with UTR ${utrToLink} not found`);
  if (txn.outcome === 'matched' || txn.outcome === 'approved') {
    throw new Error(`UTR ${utrToLink} is already bound to another paid request`);
  }

  const updated = await PayRequest.findOneAndUpdate(
    { _id: req._id, status: { $ne: 'paid' }, utr: { $exists: false } },
    {
      $set: {
        status: 'paid',
        utr: utrToLink,
        reviewedBy: params.adminId,
        reviewNote: params.note ?? 'Manually approved by admin',
        reviewedAt: ctx.now(),
      },
    },
    { new: true }
  );
  if (!updated) throw new Error('Failed to atomically claim request for approval');

  await Transaction.updateOne(
    { utr: utrToLink },
    { $set: { outcome: 'approved', requestId: String(updated._id), reason: 'admin_manual_approve' } }
  );

  ctx.realtime.emitRequestStatus({
    requestId: String(updated._id),
    photographerId: updated.photographerId,
    status: 'paid',
    utr: utrToLink,
    unlocked: updated.photoIds,
    reason: 'admin_manual_approve',
    expiresAt: updated.expiresAt,
  });

  await recordAudit({
    actorType: 'admin',
    actorId: params.adminId,
    action: 'admin_approve_request',
    targetType: 'PayRequest',
    targetId: String(updated._id),
    details: { utr: utrToLink, note: params.note },
  });

  return updated;
}

export async function adminRejectRequest(
  ctx: EngineContext,
  params: { requestId: string; adminId: string; note?: string }
) {
  const req = await PayRequest.findById(params.requestId);
  if (!req) throw new Error('Request not found');
  if (req.status === 'paid') throw new Error('Cannot reject an already paid request');

  const updated = await PayRequest.findOneAndUpdate(
    { _id: req._id, status: { $ne: 'paid' } },
    {
      $set: {
        status: 'rejected',
        reviewedBy: params.adminId,
        reviewNote: params.note ?? 'Rejected by admin',
        reviewedAt: ctx.now(),
      },
    },
    { new: true }
  );

  await Transaction.updateMany(
    { requestId: String(req._id), outcome: 'review' },
    { $set: { outcome: 'refunded', reason: params.note ?? 'admin_manual_reject' } }
  );

  if (updated) {
    ctx.realtime.emitRequestStatus({
      requestId: String(updated._id),
      photographerId: updated.photographerId,
      status: 'rejected',
      unlocked: [],
      reason: params.note ?? 'admin_manual_reject',
      expiresAt: updated.expiresAt,
    });
  }

  await recordAudit({
    actorType: 'admin',
    actorId: params.adminId,
    action: 'admin_reject_request',
    targetType: 'PayRequest',
    targetId: String(req._id),
    details: { note: params.note },
  });

  return updated;
}

