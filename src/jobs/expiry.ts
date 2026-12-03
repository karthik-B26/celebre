import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PayRequest } from '../models/PayRequest.js';
import type { RealtimeHub } from '../realtime/socket.js';
import { recordAudit } from '../security/audit.js';

export interface ExpiryScheduler {
  mode: 'bullmq' | 'memory-fallback';
  scheduleExpiry(requestId: string, delayMs: number): Promise<void>;
  sweepExpired(now?: number): Promise<number>;
  close(): Promise<void>;
}

export async function createExpiryScheduler(opts: {
  redisUrl?: string;
  realtime: RealtimeHub;
  now?: () => number;
  enableSweeper?: boolean;
}): Promise<ExpiryScheduler> {
  const nowFn = opts.now ?? Date.now;

  async function expireOne(requestId: string): Promise<boolean> {
    const updated = await PayRequest.findOneAndUpdate(
      { _id: requestId, status: 'pending' },
      { $set: { status: 'expired' } },
      { new: true }
    );
    if (!updated) return false;

    opts.realtime.emitRequestStatus({
      requestId: String(updated._id),
      photographerId: updated.photographerId,
      status: 'expired',
      expiresAt: updated.expiresAt,
      unlocked: [],
    });
    await recordAudit({
      actorType: 'system',
      actorId: 'expiry-worker',
      action: 'request_expired',
      targetType: 'PayRequest',
      targetId: String(updated._id),
      details: { expiresAt: updated.expiresAt },
    });
    return true;
  }

  async function sweepExpired(now = nowFn()): Promise<number> {
    const stale = await PayRequest.find({
      status: 'pending',
      expiresAt: { $lte: now },
    }).select('_id');
    let count = 0;
    for (const doc of stale) {
      if (await expireOne(String(doc._id))) count++;
    }
    return count;
  }

  if (opts.redisUrl) {
    let connection: Redis | null = null;
    try {
      connection = new Redis(opts.redisUrl, {
        maxRetriesPerRequest: null,
        connectTimeout: 2500,
        lazyConnect: true,
      });
      await connection.connect();
      await connection.ping();

      const queueName = 'celebrare-request-expiry';
      const queue = new Queue(queueName, { connection });
      const worker = new Worker(
        queueName,
        async (job) => {
          const { requestId } = job.data as { requestId: string };
          await expireOne(requestId);
        },
        { connection }
      );

      worker.on('failed', (job, err) => {
        console.error(`BullMQ expiry job failed for ${job?.id}:`, err);
      });

      return {
        mode: 'bullmq',
        async scheduleExpiry(requestId: string, delayMs: number) {
          await queue.add(
            'expire-request',
            { requestId },
            {
              delay: Math.max(0, delayMs),
              jobId: `expire-${requestId}`,
              removeOnComplete: true,
              removeOnFail: 100,
            }
          );
        },
        sweepExpired,
        async close() {
          await worker.close();
          await queue.close();
          await connection?.quit();
        },
      };
    } catch (err) {
      console.warn('Redis unavailable for BullMQ, using in-process expiry fallback:', (err as Error).message);
      if (connection) {
        connection.disconnect();
      }
    }
  }

  // Clean in-process timer + periodic sweeper fallback when Redis is absent
  const timers = new Map<string, NodeJS.Timeout>();
  const sweeper =
    opts.enableSweeper !== false
      ? setInterval(() => {
          sweepExpired().catch((e) => console.error('Expiry sweep error:', e));
        }, 5000)
      : null;

  return {
    mode: 'memory-fallback',
    async scheduleExpiry(requestId: string, delayMs: number) {
      if (timers.has(requestId)) {
        clearTimeout(timers.get(requestId)!);
      }
      const timer = setTimeout(() => {
        timers.delete(requestId);
        expireOne(requestId).catch((e) => console.error('Fallback timer expiry error:', e));
      }, Math.max(0, delayMs));
      timer.unref?.();
      timers.set(requestId, timer);
    },
    sweepExpired,
    async close() {
      if (sweeper) clearInterval(sweeper);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    },
  };
}

