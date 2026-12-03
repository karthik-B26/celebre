import mongoose, { Schema, Document } from 'mongoose';

export interface IPhotographer extends Document {
  email: string;
  passwordHash: string;
  name: string;
  studioName: string;
  upiId: string;
  bankName: string;
  bankSenders: string[];
  inboundAlias: string;
  createdAt: Date;
  updatedAt: Date;
}

const PhotographerSchema = new Schema<IPhotographer>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    studioName: { type: String, default: '', trim: true },
    upiId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    bankName: { type: String, default: 'HDFC', trim: true },
    bankSenders: { type: [String], required: true, default: [] },
    inboundAlias: { type: String, required: true, unique: true, lowercase: true, trim: true },
  },
  { timestamps: true }
);

export const Photographer =
  mongoose.models.Photographer || mongoose.model<IPhotographer>('Photographer', PhotographerSchema);

