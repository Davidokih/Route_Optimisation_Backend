import type { AuthenticatedUser } from '../../../shared/application/ports';
import { DomainError } from '../../../shared/domain/errors';
import type { AuditService } from '../../audit';
import { DEFAULT_CONFIG, type SystemConfig, validateConfig } from '../domain/system-config';
import type { ConfigRepository } from './ports';

type Listener = (cfg: SystemConfig) => void;

/** In-memory cache of the system configuration, persisted through the repository. */
export class ConfigService {
  private current: SystemConfig = { ...DEFAULT_CONFIG };
  private listeners: Listener[] = [];

  constructor(
    private readonly repo: ConfigRepository,
    private readonly audit: AuditService,
  ) {}

  async load(): Promise<SystemConfig> {
    this.current = { ...DEFAULT_CONFIG, ...((await this.repo.load()) ?? {}) };
    return this.current;
  }

  get(): SystemConfig {
    return this.current;
  }

  onChange(l: Listener): void {
    this.listeners.push(l);
  }

  async update(actor: AuthenticatedUser, patch: Partial<SystemConfig>): Promise<SystemConfig> {
    const before = this.current;
    const next = { ...before, ...patch };
    const problem = validateConfig(next);
    if (problem) throw new DomainError(problem, 'INVALID_CONFIG');
    await this.commit(next);
    const changed = Object.fromEntries(
      (Object.keys(patch) as (keyof SystemConfig)[])
        .filter((k) => before[k] !== next[k])
        .map((k) => [k, { from: before[k], to: next[k] }]),
    );
    await this.audit.record(actor, 'config.update', 'system', changed);
    return next;
  }

  async reset(actor: AuthenticatedUser): Promise<SystemConfig> {
    await this.commit({ ...DEFAULT_CONFIG });
    await this.audit.record(actor, 'config.reset', 'system');
    return this.current;
  }

  private async commit(cfg: SystemConfig): Promise<void> {
    this.current = cfg;
    await this.repo.save(cfg);
    for (const l of this.listeners) l(cfg);
  }
}
