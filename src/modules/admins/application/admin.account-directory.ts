import { withoutSecret } from '../../../shared/domain/account';
import type { AccountDirectory, LoginAccount } from '../../auth';
import type { AdminRepository } from './ports';

/** Exposes the `admins` collection to the auth module (admin console login). */
export class AdminAccountDirectory implements AccountDirectory {
  readonly role = 'ADMIN' as const;

  constructor(private readonly repo: AdminRepository) {}

  async findForLogin(email: string): Promise<LoginAccount | null> {
    const a = await this.repo.findByEmail(email);
    return a && { id: a.id, email: a.email, name: a.name, passwordHash: a.passwordHash, active: a.active, claims: { isSuperAdmin: a.isSuperAdmin } };
  }

  async profile(id: string) {
    const a = await this.repo.findById(id);
    return a ? { ...withoutSecret(a) } : null;
  }

  async recordLogin(id: string, at: Date) {
    await this.repo.update(id, { lastLoginAt: at });
  }
}
