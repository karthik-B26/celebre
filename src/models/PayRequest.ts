import mongoose, { Schema, Document } from 'mongoose';

export type ReqStatus = 'pending' | 'paid' | 'expired' | 'review' | 'rejected';

export interface IPayRequest extends Document {
  photographerId: string;
  eventId: string;
  guestId: string;
  photoIds: string[];
  basePaise: number;
  amountPaise: number;
  createdAt: number;
  expiresAt: number;
  status: ReqStatus;
  utr?: string;
  upiUri: string;
  qrDataUrl: string;
  reviewReason?: string;
  reviewedBy?: string;
  reviewNote?: string;
  reviewedAt?: number;
}

const PayRequestSchema = new Schema<IPayRequest>({
  photographerId: { type: String, required: true, index: true },
  eventId: { type: String, required: true, index: true },
  guestId: { type: String, required: true },
  photoIds: { type: [String], required: true },
  basePaise: { type: Number, required: true },
  amountPaise: { type: Number, required: true },
  createdAt: { type: Number, required: true },
  expiresAt: { type: Number, required: true, index: true },
  status: {
    type: String,
    required: true,
    enum: ['pending', 'paid', 'expired', 'review', 'rejected'],
    default: 'pending',
    index: true,
  },
  utr: { type: String, sparse: true, unique: true },
  upiUri: { type: String, required: true },
  qrDataUrl: { type: String, required: true },
  reviewReason: { type: String },
  reviewedBy: { type: String },
  reviewNote: { type: String },
  reviewedAt: { type: Number },
});

PayRequestSchema.index({ photographerId: 1, status: 1, amountPaise: 1 });
PayRequestSchema.index({ status: 1, expiresAt: 1 });

export const PayRequest =
  mongoose.models.PayRequest || mongoose.model<IPayRequest>('PayRequest', PayRequestSchema);

