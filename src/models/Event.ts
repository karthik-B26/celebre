import mongoose, { Schema, Document } from 'mongoose';

export interface IEvent extends Document {
  photographerId: string;
  title: string;
  slug: string;
  date: string;
  location: string;
  description: string;
  defaultPricePaise: number;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const EventSchema = new Schema<IEvent>(
  {
    photographerId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    date: { type: String, required: true, trim: true },
    location: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    defaultPricePaise: { type: Number, required: true, default: 10000, min: 100 },
    isPublished: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Event =
  mongoose.models.Event || mongoose.model<IEvent>('Event', EventSchema);

