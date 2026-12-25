import type { AuthenticatedUser, PasswordHasher } from '../../../shared/application/ports';
import { normalizeEmail } from '../../../shared/domain/account';
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from '../../../shared/domain/errors';
import type { AuditService } from '../../audit';
import { canManageAdmins, isSelfLockout, type PublicAdmin, wouldRemoveLastSuperAdmin } from '../domain/admin';
import type { AdminRepository } from './ports';

export interface CreateAdminInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
  isSuperAdmin?: boolean;
}

export interface UpdateAdminInput {
  name?: string;
  phone?: string;
  password?: string;
  isSuperAdmin?: boolean;
  active?: boolean;
}

export class AdminUseCases {
  constructor(
    private readonly repo: AdminRepository,
    private readonly hasher: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<PublicAdmin[]> {
    return this.repo.list();
  }

  private requireSuperAdmin(actor: AuthenticatedUser): void {
    if (!canManageAdmins(actor)) throw new ForbiddenError('Only a super admin can manage administrator accounts');
  }

  async create(actor: AuthenticatedUser, input: CreateAdminInput): Promise<PublicAdmin> {
    this.requireSuperAdmin(actor);
    const email = normalizeEmail(input.email);
    if (await this.repo.findByEmail(email)) throw new ConflictError('An administrator with this email already exists');
    const admin = await this.repo.create({
      name: input.name,
      email,
      phone: input.phone,
      passwordHash: await this.hasher.hash(input.password),
      isSuperAdmin: input.isSuperAdmin ?? false,
      active: true,
      createdBy: actor.sub,
    });
    await this.audit.record(actor, 'admin.create', admin.id, { email, isSuperAdmin: admin.isSuperAdmin });
    return admin;
  }

  async update(actor: AuthenticatedUser, id: string, patch: UpdateAdminInput): Promise<PublicAdmin> {
    const self = actor.sub === id;
    // anyone may edit their own name / phone / password; everything else needs super admin
    if (!self || patch.isSuperAdmin !== undefined || patch.active !== undefined) this.requireSuperAdmin(actor);
    if (isSelfLockout(actor.sub, id, patch)) throw new DomainError('You cannot deactivate or demote your own account', 'SELF_LOCKOUT');
    const target = await this.repo.findById(id);
    if (!target) throw new NotFoundError('Administrator');
    if (wouldRemoveLastSuperAdmin(target, patch, await this.repo.countActiveSuperAdmins())) {
      throw new DomainError('At least one active super admin must remain', 'LAST_SUPER_ADMIN');
    }
    const { password, ...rest } = patch;
    const update: Record<string, unknown> = { ...rest };
    if (password) update.passwordHash = await this.hasher.hash(password);
    const admin = await this.repo.update(id, update);
    await this.audit.record(actor, 'admin.update', id, { ...rest, passwordChanged: !!password });
    return admin!;
  }

  async delete(actor: AuthenticatedUser, id: string): Promise<void> {
    this.requireSuperAdmin(actor);
    if (actor.sub === id) throw new DomainError('You cannot delete your own account', 'SELF_LOCKOUT');
    const target = await this.repo.findById(id);
    if (!target) throw new NotFoundError('Administrator');
    if (wouldRemoveLastSuperAdmin(target, 'delete', await this.repo.countActiveSuperAdmins())) {
      throw new DomainError('At least one active super admin must remain', 'LAST_SUPER_ADMIN');
    }
    await this.repo.delete(id);
    await this.audit.record(actor, 'admin.delete', id);
  }

  /** True until the owner has created the first administrator (no account is auto-created). */
  async needsSetup(): Promise<boolean> {
    return (await this.repo.count()) === 0;
  }

  /**
   * First-run setup from the admin console: allowed only while the `admins`
   * collection is empty, so it cannot be used to add a second super admin later.
   */
  async createFirstSuperAdmin(input: Omit<CreateAdminInput, 'isSuperAdmin'>): Promise<PublicAdmin> {
    if (!(await this.needsSetup())) throw new ConflictError('Setup is already complete: sign in with your administrator account');
    return this.createSuperAdmin(input);
  }

  /** Used by the `npm run create-admin` command (whoever runs it has server access). */
  async createSuperAdmin(input: Omit<CreateAdminInput, 'isSuperAdmin'>): Promise<PublicAdmin> {
    const email = normalizeEmail(input.email);
    if (await this.repo.findByEmail(email)) throw new ConflictError('An administrator with this email already exists');
    return this.repo.create({
      name: input.name,
      email,
      phone: input.phone,
      passwordHash: await this.hasher.hash(input.password),
      isSuperAdmin: true,
      active: true,
      createdBy: null,
    });
  }
}
