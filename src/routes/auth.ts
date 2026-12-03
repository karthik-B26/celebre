import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { Photographer } from '../models/Photographer.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signToken, requirePhotographer, SESSION_COOKIE, type AuthedRequest } from '../auth/jwt.js';
import { recordAudit } from '../security/audit.js';

const BANK_DEFAULT_SENDERS: Record<string, string[]> = {
  HDFC: ['alerts@hdfcbank.net'],
  SBI: ['alerts@sbi.co.in', 'onlinesbi@sbi.co.in'],
  ICICI: ['alerts@icicibank.com'],
  AXIS: ['alerts@axisbank.com'],
  KOTAK: ['alerts@kotak.com'],
};

export function createAuthRouter(config: AppConfig) {
  const router = Router();

  const registerSchema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    name: z.string().min(1).max(100),
    studioName: z.string().max(120).optional().default(''),
    upiId: z.string().regex(/^[\w.\-]+@[\w.\-]+$/, 'Invalid UPI ID format (e.g. name@okhdfc)'),
    bankName: z.enum(['HDFC', 'SBI', 'ICICI', 'AXIS', 'KOTAK']).optional().default('HDFC'),
    bankSenders: z.array(z.string().email()).optional(),
  });

  router.post('/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const b = parsed.data;
    const email = b.email.toLowerCase().trim();
    const upiId = b.upiId.toLowerCase().trim();

    const existing = await Photographer.findOne({ $or: [{ email }, { upiId }] });
    if (existing) {
      res.status(409).json({
        error: existing.email === email ? 'Email already registered' : 'UPI ID already claimed by another photographer',
      });
      return;
    }

    const handle = upiId.split('@')[0].replace(/[^a-z0-9._-]/g, '') || 'studio';
    const suffix = Math.random().toString(36).slice(2, 6);
    const inboundAlias = `${handle}-${suffix}@${config.inboundAliasDomain}`;
    const bankSenders = b.bankSenders?.length
      ? b.bankSenders.map((s) => s.toLowerCase().trim())
      : BANK_DEFAULT_SENDERS[b.bankName] ?? ['alerts@hdfcbank.net'];

    const doc = await Photographer.create({
      email,
      passwordHash: hashPassword(b.password),
      name: b.name.trim(),
      studioName: b.studioName?.trim() || `${b.name.trim()} Photography`,
      upiId,
      bankName: b.bankName,
      bankSenders,
      inboundAlias,
    });

    const token = signToken(
      { sub: String(doc._id), email: doc.email, name: doc.name, role: 'photographer' },
      config.jwtSecret
    );

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 7 * 24 * 3600 * 1000,
    });

    await recordAudit({
      actorType: 'photographer',
      actorId: String(doc._id),
      action: 'photographer_registered',
      targetType: 'Photographer',
      targetId: String(doc._id),
      details: { email, upiId, bankName: b.bankName },
      ip: req.ip,
    });

    res.status(201).json({
      token,
      photographer: serializePhotographer(doc),
    });
  });

  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  router.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password required' });
      return;
    }
    const email = parsed.data.email.toLowerCase().trim();
    const doc = await Photographer.findOne({ email });
    if (!doc || !verifyPassword(parsed.data.password, doc.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = signToken(
      { sub: String(doc._id), email: doc.email, name: doc.name, role: 'photographer' },
      config.jwtSecret
    );

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 7 * 24 * 3600 * 1000,
    });

    await recordAudit({
      actorType: 'photographer',
      actorId: String(doc._id),
      action: 'photographer_login',
      targetType: 'Photographer',
      targetId: String(doc._id),
      ip: req.ip,
    });

    res.json({ token, photographer: serializePhotographer(doc) });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE);
    res.json({ ok: true });
  });

  router.get('/me', requirePhotographer(config.jwtSecret), async (req: AuthedRequest, res) => {
    const doc = await Photographer.findById(req.photographer!.sub);
    if (!doc) {
      res.status(404).json({ error: 'Photographer not found' });
      return;
    }
    res.json({ photographer: serializePhotographer(doc) });
  });

  return router;
}

export function serializePhotographer(doc: {
  _id: unknown;
  email: string;
  name: string;
  studioName: string;
  upiId: string;
  bankName: string;
  bankSenders: string[];
  inboundAlias: string;
}) {
  return {
    id: String(doc._id),
    email: doc.email,
    name: doc.name,
    studioName: doc.studioName,
    upiId: doc.upiId,
    bankName: doc.bankName,
    bankSenders: doc.bankSenders,
    inboundAlias: doc.inboundAlias,
  };
}

