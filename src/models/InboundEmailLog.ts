import mongoose, { Schema, Document } from 'mongoose';

export interface IInboundEmailLog extends Document {
  from: string;
  to?: string;
  subject?: string;
  authResults: string;
  bodySnippet: string;
  parsedBank?: string;
  parsedUtr?: string;
  parsedAmountPaise?: number;
  parsedVpa?: string;
  outcome: string;
  reason?: string;
  photographerId?: string;
  requestId?: string;
  simulated: boolean;
  receivedAt: number;
}

const InboundEmailLogSchema = new Schema<IInboundEmailLog>({
  from: { type: String, required: true },
  to: { type: String },
  subject: { type: String },
  authResults: { type: String, default: '' },
  bodySnippet: { type: String, required: true },
  parsedBank: { type: String },
  parsedUtr: { type: String },
  parsedAmountPaise: { type: Number },
  parsedVpa: { type: String },
  outcome: { type: String, required: true, index: true },
  reason: { type: String },
  photographerId: { type: String, index: true },
  requestId: { type: String },
  simulated: { type: Boolean, default: false },
  receivedAt: { type: Number, required: true, index: true },
});

export const InboundEmailLog =
  mongoose.models.InboundEmailLog || mongoose.model<IInboundEmailLog>('InboundEmailLog', InboundEmailLogSchema);

