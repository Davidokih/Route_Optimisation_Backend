import { withoutSecret } from '../../../shared/domain/account';
import type { AccountDirectory, LoginAccount } from '../../auth';
import type { DispatcherRepository } from './ports';

/** Exposes the `dispatchers` collection to the auth module (dispatch console login). */
export class DispatcherAccountDirectory implements AccountDirectory {
  readonly role = 'DISPATCHER' as const;

  constructor(private readonly repo: DispatcherRepository) {}

  async findForLogin(email: string): Promise<LoginAccount | null> {
    const d = await this.repo.findByEmail(email);
    return d && { id: d.id, email: d.email, name: d.name, passwordHash: d.passwordHash, active: d.active, claims: { staffCode: d.staffCode } };
  }

  async profile(id: string) {
    const d = await this.repo.findById(id);
    return d ? { ...withoutSecret(d) } : null;
  }

  async recordLogin(id: string, at: Date) {
    await this.repo.update(id, { lastLoginAt: at });
  }
}
