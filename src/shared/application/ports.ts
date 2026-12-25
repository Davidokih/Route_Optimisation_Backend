/** Cross-cutting ports used by more than one module. */

/** The three account types; each lives in its own collection with its own schema. */
export type Role = 'ADMIN' | 'DISPATCHER' | 'RIDER';

/** Identity attached to every authenticated request / socket (JWT claims). */
export interface AuthenticatedUser {
  sub: string;
  email: string;
  role: Role;
  name: string;
  /** RIDER accounts: the rider code (R-001). */
  riderId?: string | null;
  /** DISPATCHER accounts: the staff code (D-001). */
  staffCode?: string | null;
  /** ADMIN accounts: may manage other administrators. */
  isSuperAdmin?: boolean;
}

export interface TokenVerifier {
  verify(token: string): AuthenticatedUser;
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(plain: string, hash: string): Promise<boolean>;
}

export type RealtimeEvent =
  | { type: 'fleet:snapshot'; payload: unknown }
  | { type: 'rider:position'; payload: unknown }
  | { type: 'cycle:completed'; payload: unknown }
  | { type: 'metrics'; payload: unknown }
  | { type: 'log'; payload: { level: 'info' | 'warn' | 'error'; message: string; at: number } };

/** Pushes events to dashboards and riders (implemented by the Socket.io server). */
export interface EventPublisher {
  toDashboards(event: RealtimeEvent): void;
  toRider(riderId: string, event: string, payload: unknown): void;
  connectionCounts(): { riders: number; dashboards: number };
}

export interface Clock {
  now(): number;
}

export type LogMeta = Record<string, unknown>;

/** Structured logger port (implemented with pino in shared/infrastructure). */
export interface Logger {
  trace(msg: string, meta?: LogMeta): void;
  debug(msg: string, meta?: LogMeta): void;
  info(msg: string, meta?: LogMeta): void;
  warn(msg: string, meta?: LogMeta): void;
  error(msg: string, meta?: LogMeta): void;
  fatal(msg: string, meta?: LogMeta): void;
  /** Logger whose every line carries `bindings` (e.g. { module: 'orders' }). */
  child(bindings: LogMeta): Logger;
}

/** Latency probe for a backing service (Redis, MongoDB...). */
export interface HealthProbe {
  ping(): Promise<number>;
}
