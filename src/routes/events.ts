import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { Photographer } from '../models/Photographer.js';
import { Event } from '../models/Event.js';
import { Photo } from '../models/Photo.js';
import { requirePhotographer, type AuthedRequest } from '../auth/jwt.js';
import type { StorageService } from '../storage/index.js';
import { processUploadedPhoto } from '../storage/imageProc.js';
import { recordAudit } from '../security/audit.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
});

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'event';
}

export function createEventsRouter(config: AppConfig, storage: StorageService) {
  const router = Router();
  const auth = requirePhotographer(config.jwtSecret);

  // Public gallery list of published events with photographer info and photo counts
  router.get('/', async (_req, res) => {
    const events = await Event.find({ isPublished: true }).sort({ createdAt: -1 });
    const phIds = [...new Set(events.map((e) => e.photographerId))];
    const photographers = await Photographer.find({ _id: { $in: phIds } });
    const phMap = new Map(photographers.map((p) => [String(p._id), p]));

    const counts = await Photo.aggregate<{ _id: string; count: number; coverId: string }>([
      { $group: { _id: '$eventId', count: { $sum: 1 }, coverId: { $first: '$_id' } } },
    ]);
    const countMap = new Map(counts.map((c) => [c._id, c]));

    res.json({
      events: events.map((e) => {
        const ph = phMap.get(e.photographerId);
        const stats = countMap.get(String(e._id));
        return {
          id: String(e._id),
          photographerId: e.photographerId,
          photographerName: ph?.studioName || ph?.name || 'Photographer',
          photographerUpi: ph?.upiId ?? '',
          title: e.title,
          slug: e.slug,
          date: e.date,
          location: e.location,
          description: e.description,
          defaultPricePaise: e.defaultPricePaise,
          photoCount: stats?.count ?? 0,
          coverPreviewUrl: stats?.coverId ? `/api/events/preview/${stats.coverId}` : null,
        };
      }),
    });
  });

  // Watermarked preview image endpoint (never returns full-res unwatermarked original)
  router.get('/preview/:photoId', async (req, res) => {
    const photo = await Photo.findById(req.params.photoId);
    if (!photo) {
      res.sendStatus(404);
      return;
    }
    const buf = await storage.getLocalFile(photo.previewKey);
    if (!buf) {
      res.sendStatus(404);
      return;
    }
    res.setHeader('Content-Type', photo.mimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  });

  // Public event details + watermarked photo list
  router.get('/:idOrSlug', async (req, res) => {
    const q = req.params.idOrSlug;
    const isObjectId = /^[a-f0-9]{24}$/i.test(q);
    const event = isObjectId
      ? await Event.findById(q)
      : await Event.findOne({ slug: q.toLowerCase() });

    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }

    const [photographer, photos] = await Promise.all([
      Photographer.findById(event.photographerId),
      Photo.find({ eventId: String(event._id) }).sort({ createdAt: 1 }),
    ]);

    res.json({
      event: {
        id: String(event._id),
        photographerId: event.photographerId,
        photographerName: photographer?.studioName || photographer?.name || 'Photographer',
        photographerUpi: photographer?.upiId ?? '',
        title: event.title,
        slug: event.slug,
        date: event.date,
        location: event.location,
        description: event.description,
        defaultPricePaise: event.defaultPricePaise,
      },
      photos: photos.map((p) => ({
        id: String(p._id),
        eventId: p.eventId,
        photographerId: p.photographerId,
        title: p.title,
        filename: p.filename,
        pricePaise: p.pricePaise,
        width: p.width,
        height: p.height,
        previewUrl: `/api/events/preview/${p._id}`,
      })),
    });
  });

  const createEventSchema = z.object({
    title: z.string().min(2).max(120),
    date: z.string().min(4).max(40),
    location: z.string().max(120).optional().default(''),
    description: z.string().max(500).optional().default(''),
    defaultPricePaise: z.number().int().min(100).max(5_000_000).default(10000),
    slug: z.string().max(60).optional(),
  });

  router.post('/', auth, async (req: AuthedRequest, res) => {
    const parsed = createEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid event data' });
      return;
    }
    const b = parsed.data;
    const baseSlug = slugify(b.slug || b.title);
    const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

    const doc = await Event.create({
      photographerId: req.photographer!.sub,
      title: b.title.trim(),
      slug: uniqueSlug,
      date: b.date.trim(),
      location: b.location.trim(),
      description: b.description.trim(),
      defaultPricePaise: b.defaultPricePaise,
      isPublished: true,
    });

    await recordAudit({
      actorType: 'photographer',
      actorId: req.photographer!.sub,
      action: 'event_created',
      targetType: 'Event',
      targetId: String(doc._id),
      details: { title: doc.title, slug: doc.slug },
      ip: req.ip,
    });

    res.status(201).json({
      event: {
        id: String(doc._id),
        photographerId: doc.photographerId,
        title: doc.title,
        slug: doc.slug,
        date: doc.date,
        location: doc.location,
        description: doc.description,
        defaultPricePaise: doc.defaultPricePaise,
        isPublished: doc.isPublished,
      },
    });
  });

  // Upload photos to an event (supports single or multi-file upload)
  router.post('/:id/photos', auth, upload.array('photos', 20), async (req: AuthedRequest, res) => {
    const event = await Event.findById(req.params.id);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    if (event.photographerId !== req.photographer!.sub) {
      res.status(403).json({ error: 'You do not own this event' });
      return;
    }

    const files = (req.files as Express.Multer.File[]) ?? [];
    if (!files.length) {
      res.status(400).json({ error: 'At least one image file is required in field "photos"' });
      return;
    }

    const photographer = await Photographer.findById(event.photographerId);
    const watermarkText = (photographer?.studioName || photographer?.name || 'CELEBRARE').toUpperCase();
    const customPrice = req.body.pricePaise ? Number(req.body.pricePaise) : event.defaultPricePaise;
    const pricePaise = Number.isFinite(customPrice) && customPrice >= 100 ? Math.round(customPrice) : event.defaultPricePaise;

    const created = [];
    for (const file of files) {
      const processed = await processUploadedPhoto(file.buffer, watermarkText);
      const photoDoc = new Photo({
        eventId: String(event._id),
        photographerId: event.photographerId,
        title: req.body.title?.trim() || file.originalname.replace(/\.[^.]+$/, ''),
        filename: file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_'),
        pricePaise,
        storageKey: 'pending',
        previewKey: 'pending',
        mimeType: processed.mimeType,
        width: processed.width,
        height: processed.height,
      });
      const pid = String(photoDoc._id);
      const storageKey = `originals/${event._id}/${pid}.jpg`;
      const previewKey = `previews/${event._id}/${pid}.jpg`;

      await Promise.all([
        storage.putObject(storageKey, processed.originalBuffer, 'image/jpeg'),
        storage.putObject(previewKey, processed.previewBuffer, 'image/jpeg'),
      ]);

      photoDoc.storageKey = storageKey;
      photoDoc.previewKey = previewKey;
      await photoDoc.save();

      created.push({
        id: pid,
        eventId: photoDoc.eventId,
        title: photoDoc.title,
        filename: photoDoc.filename,
        pricePaise: photoDoc.pricePaise,
        width: photoDoc.width,
        height: photoDoc.height,
        previewUrl: `/api/events/preview/${pid}`,
      });
    }

    await recordAudit({
      actorType: 'photographer',
      actorId: req.photographer!.sub,
      action: 'photos_uploaded',
      targetType: 'Event',
      targetId: String(event._id),
      details: { count: created.length },
      ip: req.ip,
    });

    res.status(201).json({ photos: created });
  });

  return router;
}

