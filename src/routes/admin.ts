import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { Photographer } from '../models/Photographer.js';
import { Event } from '../models/Event.js';
import { PayRequest } from '../models/PayRequest.js';
import { Transaction } from '../models/Transaction.js';
import { InboundEmailLog } from '../models/InboundEmailLog.js';
import { AuditLog } from '../models/AuditLog.js';
import {
  adminApproveRequest,
  adminRejectRequest,
  computeEffectiveStatus,
  type EngineContext,
} from '../services/paymentEngine.js';
import { recordAudit } from '../security/audit.js';

export function createAdminRouter(config: AppConfig, ctx: EngineContext) {
  const router = Router();

  const requireAdmin: RequestHandler = (req, res, next) => {
    const key = req.header('x-admin-key');
    if (key !== config.adminKey) {
      res.status(401).json({ error: 'Invalid admin key' });
      return;
    }
    next();
  };

  router.post('/verify', (req, res) => {
    const key = String(req.body?.adminKey ?? req.header('x-admin-key') ?? '');
    if (key !== config.adminKey) {
      res.status(401).json({ error: 'Invalid admin key' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/overview', requireAdmin, async (_req, res) => {
    const now = ctx.now();
    const [photographers, events, requests, transactions, inboundLogs, auditLogs] = await Promise.all([
      Photographer.find().select('-passwordHash').sort({ createdAt: -1 }),
      Event.find().sort({ createdAt: -1 }),
      PayRequest.find().sort({ createdAt: -1 }).limit(150),
      Transaction.find().sort({ receivedAt: -1 }).limit(150),
      InboundEmailLog.find().sort({ receivedAt: -1 }).limit(150),
      AuditLog.find().sort({ createdAt: -1 }).limit(150),
    ]);

    const phMap = new Map(photographers.map((p) => [String(p._id), p]));
    const evMap = new Map(events.map((e) => [String(e._id), e]));

    const serializedRequests = requests.map((r) => {
      const ph = phMap.get(r.photographerId);
      const ev = evMap.get(r.eventId);
      return {
        id: String(r._id),
        photographerId: r.photographerId,
        photographerName: ph?.studioName || ph?.name || r.photographerId,
        upiId: ph?.upiId ?? '',
        eventId: r.eventId,
        eventTitle: ev?.title ?? r.eventId,
        guestId: r.guestId,
        photoIds: r.photoIds,
        basePaise: r.basePaise,
        amountPaise: r.amountPaise,
        status: computeEffectiveStatus(r, now),
        rawStatus: r.status,
        utr: r.utr,
        reviewReason: r.reviewReason,
        reviewedBy: r.reviewedBy,
        reviewNote: r.reviewNote,
        reviewedAt: r.reviewedAt,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      };
    });

    res.json({
      photographers: photographers.map((p) => ({
        id: String(p._id),
        name: p.name,
        studioName: p.studioName,
        email: p.email,
        upiId: p.upiId,
        bankName: p.bankName,
        bankSenders: p.bankSenders,
        inboundAlias: p.inboundAlias,
      })),
      requests: serializedRequests,
      reviewRequests: serializedRequests.filter((r) => r.status === 'review'),
      transactions,
      inboundLogs,
      suspiciousLogs: inboundLogs.filter((l) => l.outcome === 'rejected' || l.outcome === 'duplicate' || l.outcome === 'review'),
      auditLogs,
    });
  });

  // Legacy-compatible /api/admin/review endpoint
  router.get('/review', requireAdmin, async (_req, res) => {
    const [logs, reviewRequests] = await Promise.all([
      InboundEmailLog.find({ outcome: { $ne: 'matched' } }).sort({ receivedAt: -1 }).limit(100),
      PayRequest.find({ status: 'review' }).sort({ createdAt: -1 }).limit(100),
    ]);
    res.json({ log: logs, reviewRequests });
  });

  const actionSchema = z.object({
    utr: z.string().optional(),
    note: z.string().max(300).optional(),
    adminId: z.string().max(80).optional(),
  });

  router.post('/requests/:id/approve', requireAdmin, async (req, res) => {
    const parsed = actionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    try {
      const updated = await adminApproveRequest(ctx, {
        requestId: req.params.id,
        utr: parsed.data.utr,
        note: parsed.data.note,
        adminId: parsed.data.adminId ?? 'admin',
      });
      res.json({ ok: true, request: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/requests/:id/reject', requireAdmin, async (req, res) => {
    const parsed = actionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    try {
      const updated = await adminRejectRequest(ctx, {
        requestId: req.params.id,
        note: parsed.data.note,
        adminId: parsed.data.adminId ?? 'admin',
      });
      res.json({ ok: true, request: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/transactions/:utr/refund', requireAdmin, async (req, res) => {
    const note = String(req.body?.note ?? 'Marked refunded by admin');
    const txn = await Transaction.findOneAndUpdate(
      { utr: req.params.utr, outcome: 'review' },
      { $set: { outcome: 'refunded', reason: note } },
      { new: true }
    );
    if (!txn) {
      res.status(404).json({ error: 'Review transaction not found' });
      return;
    }
    await recordAudit({
      actorType: 'admin',
      actorId: 'admin',
      action: 'admin_mark_refunded',
      targetType: 'Transaction',
      targetId: req.params.utr,
      details: { note },
      ip: req.ip,
    });
    res.json({ ok: true, transaction: txn });
  });

  return router;
}

