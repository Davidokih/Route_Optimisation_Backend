import type { AuthenticatedUser, PasswordHasher } from '../../../shared/application/ports';
import { nextCode, normalizeEmail } from '../../../shared/domain/account';
import { ConflictError, NotFoundError } from '../../../shared/domain/errors';
import type { AuditService } from '../../audit';
import type { DispatchZone, PublicDispatcher, Shift } from '../domain/dispatcher';
import type { DispatcherRepository } from './ports';

export interface CreateDispatcherInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
  zones: DispatchZone[];
  shift: Shift;
}

export type UpdateDispatcherInput = Partial<Omit<CreateDispatcherInput, 'email'> & { active: boolean }>;

/** Admin management of dispatch-desk staff accounts. */
export class DispatcherUseCases {
  constructor(
    private readonly repo: DispatcherRepository,
    private readonly hasher: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<PublicDispatcher[]> {
    return this.repo.list();
  }

  async create(actor: AuthenticatedUser, input: CreateDispatcherInput): Promise<PublicDispatcher> {
    const email = normalizeEmail(input.email);
    if (await this.repo.findByEmail(email)) throw new ConflictError('A dispatcher with this email already exists');
    const dispatcher = await this.repo.create({
      staffCode: nextCode('D', await this.repo.lastStaffCode()),
      name: input.name,
      email,
      phone: input.phone,
      passwordHash: await this.hasher.hash(input.password),
      zones: input.zones,
      shift: input.shift,
      active: true,
    });
    await this.audit.record(actor, 'dispatcher.create', dispatcher.staffCode, { email, zones: input.zones, shift: input.shift });
    return dispatcher;
  }

  async update(actor: AuthenticatedUser, id: string, patch: UpdateDispatcherInput): Promise<PublicDispatcher> {
    const { password, ...rest } = patch;
    const update: Record<string, unknown> = { ...rest };
    if (password) update.passwordHash = await this.hasher.hash(password);
    const dispatcher = await this.repo.update(id, update);
    if (!dispatcher) throw new NotFoundError('Dispatcher');
    await this.audit.record(actor, 'dispatcher.update', dispatcher.staffCode, { ...rest, passwordChanged: !!password });
    return dispatcher;
  }

  async delete(actor: AuthenticatedUser, id: string): Promise<void> {
    const d = await this.repo.findById(id);
    if (!d || !(await this.repo.delete(id))) throw new NotFoundError('Dispatcher');
    await this.audit.record(actor, 'dispatcher.delete', d.staffCode);
  }
}
