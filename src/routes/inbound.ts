import express, { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { verifyInboundSignature } from '../security/hmac.js';
import { ingestInboundEmail, type EngineContext } from '../services/paymentEngine.js';

export function createInboundRouter(config: AppConfig, ctx: EngineContext) {
  const router = Router();

  // Cloudflare Email Worker posts here, HMAC-SHA256 signed over the raw body
  router.post(
    '/inbound-email',
    express.raw({ type: '*/*', limit: '1mb' }),
    async (req, res) => {
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
      const check = verifyInboundSignature(
        rawBuf,
        req.header('x-signature'),
        config.inboundSecret,
        req.header('x-timestamp')
      );
      if (!check.ok) {
        res.status(401).json({ error: check.reason ?? 'Unauthorized webhook signature' });
        return;
      }

      try {
        const payload = JSON.parse(rawBuf.toString('utf8'));
        const result = await ingestInboundEmail(ctx, {
          from: String(payload.from ?? ''),
          to: payload.to ? String(payload.to) : undefined,
          subject: payload.subject ? String(payload.subject) : undefined,
          authResults: String(payload.authResults ?? ''),
          body: String(payload.body ?? ''),
          emailDate: payload.emailDate ? String(payload.emailDate) : undefined,
          simulated: Boolean(payload.simulated),
          receivedAt: ctx.now(),
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // Interactive demo simulator endpoint (disabled in production unless ALLOW_SIMULATED=true)
  const simSchema = z.object({
    from: z.string().min(1),
    to: z.string().optional(),
    subject: z.string().optional(),
    authResults: z.string().default('mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net'),
    body: z.string().min(1),
    receivedAtOffsetMs: z.number().optional(),
  });

  router.post('/demo/simulate-email', express.json({ limit: '1mb' }), async (req, res) => {
    if (!config.allowSimulated) {
      res.status(403).json({ error: 'Simulated emails are disabled in production mode' });
      return;
    }
    const parsed = simSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid simulation payload' });
      return;
    }
    const b = parsed.data;
    const result = await ingestInboundEmail(ctx, {
      from: b.from,
      to: b.to,
      subject: b.subject ?? 'UPI Credit Alert',
      authResults: b.authResults,
      body: b.body,
      simulated: true,
      receivedAt: ctx.now() + (b.receivedAtOffsetMs ?? 0),
    });
    res.json(result);
  });

  return router;
}

