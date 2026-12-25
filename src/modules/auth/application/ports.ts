import type { AuthenticatedUser, Role, TokenVerifier } from '../../../shared/application/ports';

export interface TokenService extends TokenVerifier {
  sign(claims: AuthenticatedUser): string;
}

/** What the auth module needs to check a password - nothing about the rest of the schema. */
export interface LoginAccount {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  active: boolean;
  /** Role-specific token claims (riderId, staffCode, isSuperAdmin). */
  claims: Pick<AuthenticatedUser, 'riderId' | 'staffCode' | 'isSuperAdmin'>;
}

/**
 * One directory per account type. Admins, dispatchers and riders live in separate
 * collections with different schemas; each module implements this port for its own.
 */
export interface AccountDirectory {
  readonly role: Role;
  findForLogin(email: string): Promise<LoginAccount | null>;
  /** Public profile returned by /auth/me (no secrets). */
  profile(id: string): Promise<Record<string, unknown> | null>;
  recordLogin(id: string, at: Date): Promise<void>;
}
