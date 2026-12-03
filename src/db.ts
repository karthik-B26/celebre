import mongoose from 'mongoose';

let connectedUri: string | null = null;

export async function connectDb(uri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1 && connectedUri === uri) {
    return mongoose;
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(uri);
  connectedUri = uri;
  return mongoose;
}

export async function disconnectDb(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  connectedUri = null;
}

export async function ensureIndexes(): Promise<void> {
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.syncIndexes())
  );
}

