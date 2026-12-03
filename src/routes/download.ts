import { Router } from 'express';
import { Photo } from '../models/Photo.js';
import { canDownloadPhoto } from '../services/paymentEngine.js';
import type { StorageService } from '../storage/index.js';
import { recordAudit } from '../security/audit.js';

export function createDownloadRouter(storage: StorageService) {
  const router = Router();

  // Signed expiring local download route (used when Cloudflare R2 is not configured)
  router.get('/file/:token', async (req, res) => {
    const verified = storage.verifyLocalDownloadToken(req.params.token);
    if (!verified) {
      res.status(403).json({ error: 'Invalid or expired download URL' });
      return;
    }

    const allowed = await canDownloadPhoto(verified.requestId, verified.photoId);
    if (!allowed) {
      res.status(402).json({ error: 'Payment not confirmed for this photo' });
      return;
    }

    const buf = await storage.getLocalFile(verified.storageKey);
    if (!buf) {
      res.status(404).json({ error: 'Photo file missing from storage' });
      return;
    }

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${verified.filename.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  });

  // Issues a signed, expiring download URL (R2 presigned URL or HMAC local URL)
  router.get('/:rid/:photoId', async (req, res) => {
    const { rid, photoId } = req.params;
    const allowed = await canDownloadPhoto(rid, photoId);
    if (!allowed) {
      res.status(402).json({ error: 'Payment required before download' });
      return;
    }

    const photo = await Photo.findById(photoId);
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }

    const signed = await storage.createSignedDownloadUrl({
      storageKey: photo.storageKey,
      filename: photo.filename,
      requestId: rid,
      photoId,
      ttlSeconds: 300,
    });

    await recordAudit({
      actorType: 'guest',
      actorId: rid,
      action: 'signed_download_issued',
      targetType: 'Photo',
      targetId: photoId,
      details: { provider: signed.provider, expiresAt: signed.expiresAt },
      ip: req.ip,
    });

    res.json(signed);
  });

  return router;
}

