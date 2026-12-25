export interface AuditEntry {
  actorId: string;
  actorEmail: string;
  action: string;
  target?: string;
  details?: Record<string, unknown>;
  createdAt: Date;
}
