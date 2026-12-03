import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { Photographer } from '../models/Photographer.js';
import { Event } from '../models/Event.js';
import { PayRequest } from '../models/PayRequest.js';
import { Transaction } from '../models/Transaction.js';
import { requirePhotographer, type AuthedRequest } from '../auth/jwt.js';
import { serializePhotographer } from './auth.js';
import { recordAudit } from '../security/audit.js';
import { computeEffectiveStatus } from '../services/paymentEngine.js';

export function createPhotographerRouter(config: AppConfig, nowFn: () => number = Date.now) {
  const router = Router();
  const auth = requirePhotographer(config.jwtSecret);

  const profilePatchSchema = z.object({
    name: z.string().min(1).max(100).optional(),
    studioName: z.string().min(1).max(120).optional(),
    upiId: z.string().regex(/^[\w.\-]+@[\w.\-]+$/).optional(),
    bankName: z.enum(['HDFC', 'SBI', 'ICICI', 'AXIS', 'KOTAK']).optional(),
    bankSenders: z.array(z.string().email()).min(1).optional(),
  });

  router.patch('/profile', auth, async (req: AuthedRequest, res) => {
    const parsed = profilePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update' });
      return;
    }
    const patch = { ...parsed.data };
    if (patch.upiId) patch.upiId = patch.upiId.toLowerCase().trim();
    if (patch.bankSenders) patch.bankSenders = patch.bankSenders.map((s) => s.toLowerCase().trim());

    try {
      const updated = await Photographer.findByIdAndUpdate(
        req.photographer!.sub,
        { $set: patch },
        { new: true }
      );
      if (!updated) {
        res.status(404).json({ error: 'Photographer not found' });
        return;
      }
      await recordAudit({
        actorType: 'photographer',
        actorId: String(updated._id),
        action: 'photographer_profile_updated',
        targetType: 'Photographer',
        targetId: String(updated._id),
        details: patch,
        ip: req.ip,
      });
      res.json({ photographer: serializePhotographer(updated) });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        res.status(409).json({ error: 'UPI ID already in use by another photographer' });
        return;
      }
      throw err;
    }
  });

  router.get('/events', auth, async (req: AuthedRequest, res) => {
    const events = await Event.find({ photographerId: req.photographer!.sub }).sort({ createdAt: -1 });
    res.json({
      events: events.map((e) => ({
        id: String(e._id),
        photographerId: e.photographerId,
        title: e.title,
        slug: e.slug,
        date: e.date,
        location: e.location,
        description: e.description,
        defaultPricePaise: e.defaultPricePaise,
        isPublished: e.isPublished,
      })),
    });
  });

  router.get('/requests', auth, async (req: AuthedRequest, res) => {
    const photographerId = req.photographer!.sub;
    const now = nowFn();
    const [requests, txns] = await Promise.all([
      PayRequest.find({ photographerId }).sort({ createdAt: -1 }).limit(100),
      Transaction.find({ photographerId }).sort({ receivedAt: -1 }).limit(100),
    ]);

    res.json({
      requests: requests.map((r) => ({
        id: String(r._id),
        eventId: r.eventId,
        guestId: r.guestId,
        photoIds: r.photoIds,
        basePaise: r.basePaise,
        amountPaise: r.amountPaise,
        status: computeEffectiveStatus(r, now),
        utr: r.utr,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      })),
      transactions: txns,
    });
  });

  return router;
}

