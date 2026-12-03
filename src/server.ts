import http from 'node:http';
import { loadConfig } from './config.js';
import { connectDb, ensureIndexes } from './db.js';
import { createStorageService } from './storage/index.js';
import { createRealtimeHub } from './realtime/socket.js';
import { createExpiryScheduler } from './jobs/expiry.js';
import { createApp } from './app.js';
import type { EngineContext } from './services/paymentEngine.js';

async function main() {
  const config = loadConfig();
  await connectDb(config.mongodbUri);
  await ensureIndexes();

  const storage = createStorageService(config);
  const httpServer = http.createServer();
  const realtime = createRealtimeHub(httpServer);
  const expiry = await createExpiryScheduler({
    redisUrl: config.redisUrl || undefined,
    realtime,
  });

  const engineCtx: EngineContext = {
    allowSimulated: config.allowSimulated,
    trustedAuthservId: config.trustedAuthservId || undefined,
    now: Date.now,
    realtime,
    expiry,
  };

  const app = createApp({ config, storage, engineCtx });
  httpServer.on('request', app);

  httpServer.listen(config.port, () => {
    console.log(
      `Celebrare server listening on http://localhost:${config.port} (storage=${storage.provider}, expiry=${expiry.mode}, allowSimulated=${config.allowSimulated})`
    );
  });

  const shutdown = async () => {
    await expiry.close();
    await realtime.close();
    httpServer.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
