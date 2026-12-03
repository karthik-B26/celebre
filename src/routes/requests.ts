import { Router } from 'express';
import { z } from 'zod';
import { PayRequest } from '../models/PayRequest.js';
import { Photo } from '../models/Photo.js';
import { Photographer } from '../models/Photographer.js';
import {
  computeEffectiveStatus,
  createPaymentRequest,
  type EngineContext,
} from '../services/paymentEngine.js';

export function createRequestsRouter(ctx: EngineContext) {
  const router = Router();

  const createSchema = z.object({
    photographerId: z.string().min(1),
    eventId: z.string().min(1),
    guestId: z.string().min(1),
    photoIds: z.array(z.string().min(1)).min(1),
    basePaise: z.number().int().positive().optional(),
  });

  router.post('/', async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request payload' });
      return;
    }

    const b = parsed.data;
    let basePaise = b.basePaise;

    // Derive server-side price from selected Photo records whenever photoIds exist in DB
    const photos = await Photo.find({ _id: { $in: b.photoIds }, eventId: b.eventId });
    if (photos.length === b.photoIds.length) {
      basePaise = photos.reduce((sum, p) => sum + p.pricePaise, 0);
    } else if (!basePaise) {
      res.status(400).json({ error: 'One or more selected photos were not found in this event' });
      return;
    }

    if (!basePaise) {
      res.status(400).json({ error: 'Unable to determine payable amount' });
      return;
    }

    try {
      const { request, upi, qrDataUrl } = await createPaymentRequest(ctx, {
        photographerId: b.photographerId,
        eventId: b.eventId,
        guestId: b.guestId,
        photoIds: b.photoIds,
        basePaise,
      });

      const photographer = await Photographer.findById(b.photographerId);

      res.status(201).json({
        id: String(request._id),
        photographerId: request.photographerId,
        photographerName: photographer?.studioName || photographer?.name || '',
        upiId: photographer?.upiId ?? '',
        inboundAlias: photographer?.inboundAlias ?? '',
        eventId: request.eventId,
        photoIds: request.photoIds,
        basePaise: request.basePaise,
        amountPaise: request.amountPaise,
        expiresAt: request.expiresAt,
        createdAt: request.createdAt,
        status: request.status,
        upi,
        qrDataUrl,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/:id', async (req, res) => {
    const doc = await PayRequest.findById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Payment request not found' });
      return;
    }
    const effective = computeEffectiveStatus(doc, ctx.now());
    res.json({
      id: String(doc._id),
      status: effective,
      amountPaise: doc.amountPaise,
      basePaise: doc.basePaise,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt,
      utr: doc.utr,
      reviewReason: doc.reviewReason,
      unlocked: effective === 'paid' ? doc.photoIds : [],
    });
  });

  return router;
}
