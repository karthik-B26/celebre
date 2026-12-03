import mongoose, { Schema, Document } from 'mongoose';

export interface ITransaction extends Document {
  utr: string;
  photographerId?: string;
  amountPaise?: number;
  vpa?: string;
  paidAt?: number;
  receivedAt: number;
  outcome: string;
  reason?: string;
  requestId?: string;
  bankFormat?: string;
  simulated: boolean;
  from?: string;
  to?: string;
}

const TransactionSchema = new Schema<ITransaction>({
  utr: { type: String, required: true, unique: true },
  photographerId: { type: String, index: true },
  amountPaise: { type: Number },
  vpa: { type: String },
  paidAt: { type: Number },
  receivedAt: { type: Number, required: true, index: true },
  outcome: { type: String, required: true, index: true },
  reason: { type: String },
  requestId: { type: String, index: true },
  bankFormat: { type: String },
  simulated: { type: Boolean, default: false },
  from: { type: String },
  to: { type: String },
});

export const Transaction =
  mongoose.models.Transaction || mongoose.model<ITransaction>('Transaction', TransactionSchema);

