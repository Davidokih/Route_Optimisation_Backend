import type { AuditEntry } from '../domain/audit-entry';

export interface AuditRepository {
  record(entry: Omit<AuditEntry, 'createdAt'>): Promise<void>;
  list(limit: number): Promise<AuditEntry[]>;
}
