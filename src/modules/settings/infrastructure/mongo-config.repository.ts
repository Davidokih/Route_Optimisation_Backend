import { model, Schema } from 'mongoose';

import type { ConfigRepository } from '../application/ports';
import type { SystemConfig } from '../domain/system-config';

const SystemConfigModel = model(
  'SystemConfig',
  new Schema({ key: { type: String, unique: true }, value: Schema.Types.Mixed }, { collection: 'system_config', timestamps: true }),
);

export class MongoConfigRepository implements ConfigRepository {
  async load() {
    const d = await SystemConfigModel.findOne({ key: 'global' }).lean();
    return (d?.value as Partial<SystemConfig>) ?? null;
  }
  async save(cfg: SystemConfig) {
    await SystemConfigModel.updateOne({ key: 'global' }, { $set: { value: cfg } }, { upsert: true });
  }
}
