import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import type { AppConfig } from './config.js';
import type { StorageService } from './storage/index.js';
import type { EngineContext } from './services/paymentEngine.js';
import { createAuthRouter } from './routes/auth.js';
import { createPhotographerRouter } from './routes/photographer.js';
import { createEventsRouter } from './routes/events.js';
import { createRequestsRouter } from './routes/requests.js';
import { createInboundRouter } from './routes/inbound.js';
import { createDownloadRouter } from './routes/download.js';
import { createAdminRouter } from './routes/admin.js';

export function createApp(opts: {
  config: AppConfig;
  storage: StorageService;
  engineCtx: EngineContext;
  disableRateLimit?: boolean;
}) {
  const { config, storage, engineCtx } = opts;
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  app.use(cookieParser());

  // Mount inbound raw-body route BEFORE express.json() so HMAC verifies raw bytes exactly
  const inboundLimiter = opts.disableRateLimit
    ? (_req: express.Request, _res: express.Response, next: express.NextFunction) => next()
    : rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false });

  app.use('/api', inboundLimiter, createInboundRouter(config, engineCtx));

  app.use(express.json({ limit: '2mb' }));

  const authLimiter = opts.disableRateLimit
    ? (_req: express.Request, _res: express.Response, next: express.NextFunction) => next()
    : rateLimit({ windowMs: 15 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false });

  const requestLimiter = opts.disableRateLimit
    ? (_req: express.Request, _res: express.Response, next: express.NextFunction) => next()
    : rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      allowSimulated: config.allowSimulated,
      storageProvider: storage.provider,
      expiryMode: engineCtx.expiry.mode,
    });
  });

  app.use('/api/auth', authLimiter, createAuthRouter(config));
  app.use('/api/photographer', createPhotographerRouter(config, engineCtx.now));
  app.use('/api/events', createEventsRouter(config, storage));
  app.use('/api/requests', requestLimiter, createRequestsRouter(engineCtx));
  app.use('/api/download', createDownloadRouter(storage));
  app.use('/api/admin', createAdminRouter(config, engineCtx));

  // Serve built React frontend in production / full-stack mode if client/dist exists
  const clientDist = path.resolve(process.cwd(), 'client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

