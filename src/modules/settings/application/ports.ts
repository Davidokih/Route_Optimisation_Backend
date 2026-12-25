import type { SystemConfig } from '../domain/system-config';

export interface ConfigRepository {
  load(): Promise<Partial<SystemConfig> | null>;
  save(cfg: SystemConfig): Promise<void>;
}
