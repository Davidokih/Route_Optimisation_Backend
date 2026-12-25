import { model, Schema } from 'mongoose';

import type { AuditRepository } from '../application/ports';
import type { AuditEntry } from '../domain/audit-entry';

const AuditLogModel = model(
  'AuditLog',
  new Schema(
    {
      actorId: String,
      actorEmail: String,
      action: { type: String, index: true },
      target: String,
      details: Schema.Types.Mixed,
      createdAt: { type: Date, default: Date.now, index: true },
    },
    { collection: 'audit_log' },
  ),
);

export class MongoAuditRepository implements AuditRepository {
  async record(e: Omit<AuditEntry, 'createdAt'>) {
    await AuditLogModel.create({ ...e, createdAt: new Date() });
  }
  async list(limit: number) {
    const docs = await AuditLogModel.find().sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(({ _id, __v, ...rest }) => rest as unknown as AuditEntry);
  }
}
