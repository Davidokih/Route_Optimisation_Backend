import type { AuthenticatedUser, Logger } from '../../../shared/application/ports';
import { silentLogger } from '../../../shared/infrastructure/logger';
import type { AuditEntry } from '../domain/audit-entry';
import type { AuditRepository } from './ports';

/** Records every administrative write (who, what, target, details). */
export class AuditService {
  constructor(
    private readonly repo: AuditRepository,
    private readonly logger: Logger = silentLogger,
  ) {}

  record(actor: AuthenticatedUser, action: string, target?: string, details?: Record<string, unknown>): Promise<void> {
    this.logger.info(`admin action: ${action}`, { by: actor.email, role: actor.role, target, details });
    return this.repo.record({ actorId: actor.sub, actorEmail: actor.email, action, target, details });
  }

  list(limit: number): Promise<AuditEntry[]> {
    return this.repo.list(limit);
  }
}
