import mongoose, { Schema, Document } from 'mongoose';

export interface IAuditLog extends Document {
  actorType: 'system' | 'admin' | 'photographer' | 'guest' | 'webhook';
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  ip?: string;
  createdAt: number;
}

const AuditLogSchema = new Schema<IAuditLog>({
  actorType: { type: String, required: true },
  actorId: { type: String, required: true },
  action: { type: String, required: true, index: true },
  targetType: { type: String, required: true },
  targetId: { type: String, required: true, index: true },
  details: { type: Schema.Types.Mixed },
  ip: { type: String },
  createdAt: { type: Number, required: true, index: true },
});

export const AuditLog =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

