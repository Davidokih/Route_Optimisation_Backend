import { withoutSecret } from '../../../shared/domain/account';
import type { AccountDirectory, LoginAccount } from '../../auth';
import type { RiderProfileRepository } from './ports';

/** Exposes the `riders` collection to the auth module (rider app / simulator login). */
export class RiderAccountDirectory implements AccountDirectory {
  readonly role = 'RIDER' as const;

  constructor(private readonly repo: RiderProfileRepository) {}

  async findForLogin(email: string): Promise<LoginAccount | null> {
    const r = await this.repo.findByEmail(email);
    return r && { id: r.riderId, email: r.email, name: r.name, passwordHash: r.passwordHash, active: r.active, claims: { riderId: r.riderId } };
  }

  async profile(riderId: string) {
    const r = await this.repo.get(riderId);
    return r ? { id: r.riderId, ...withoutSecret(r) } : null;
  }

  async recordLogin(riderId: string, at: Date) {
    await this.repo.update(riderId, { lastLoginAt: at });
  }
}
