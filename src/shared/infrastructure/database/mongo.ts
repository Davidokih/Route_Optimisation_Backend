import mongoose from 'mongoose';

import type { HealthProbe } from '../../application/ports';

export async function connectMongo(uri: string, dbName: string): Promise<void> {
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10_000 });
}

export function disconnectMongo(): Promise<void> {
  return mongoose.disconnect();
}

export class MongoHealthProbe implements HealthProbe {
  async ping(): Promise<number> {
    const t0 = performance.now();
    await mongoose.connection.db!.admin().ping();
    return Math.round((performance.now() - t0) * 100) / 100;
  }
}
