import { AuditLog } from '../models/AuditLog.js';

export interface AuditEntryInput {
  actorType: 'system' | 'admin' | 'photographer' | 'guest' | 'webhook';
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  ip?: string;
}

export async function recordAudit(entry: AuditEntryInput): Promise<void> {
  try {
    await AuditLog.create({
      ...entry,
      createdAt: Date.now(),
    });
  } catch (err) {
    // Audit failure must never crash payment confirmation, but should be logged
    console.error('AuditLog write error:', err);
  }
}

