import mongoose, { Schema, Document } from 'mongoose';

export interface IPhoto extends Document {
  eventId: string;
  photographerId: string;
  title: string;
  filename: string;
  pricePaise: number;
  storageKey: string;
  previewKey: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: Date;
}

const PhotoSchema = new Schema<IPhoto>(
  {
    eventId: { type: String, required: true, index: true },
    photographerId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true },
    filename: { type: String, required: true },
    pricePaise: { type: Number, required: true, min: 100 },
    storageKey: { type: String, required: true },
    previewKey: { type: String, required: true },
    mimeType: { type: String, default: 'image/jpeg' },
    width: { type: Number, default: 1200 },
    height: { type: Number, default: 800 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const Photo =
  mongoose.models.Photo || mongoose.model<IPhoto>('Photo', PhotoSchema);

