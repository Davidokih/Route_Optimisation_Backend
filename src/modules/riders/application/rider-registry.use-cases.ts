import type { AuthenticatedUser, PasswordHasher } from '../../../shared/application/ports';
import { nextCode, normalizeEmail } from '../../../shared/domain/account';
import { ConflictError, NotFoundError } from '../../../shared/domain/errors';
import type { AuditService } from '../../audit';
import type { FleetBroadcaster, FleetStateRepository, MutationQueue } from '../../fleet';
import { DEFAULT_CAPACITY_KG, type PublicRiderProfile, type VehicleType } from '../domain/rider-profile';
import type { RiderPresence, RiderProfileRepository } from './ports';

export interface CreateRiderInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
  vehicleType: VehicleType;
  capacityKg?: number;
}

export interface UpdateRiderInput {
  name?: string;
  phone?: string;
  password?: string;
  vehicleType?: VehicleType;
  capacityKg?: number;
  active?: boolean;
}

export interface RiderRegistryDeps {
  profiles: RiderProfileRepository;
  hasher: PasswordHasher;
  presence: RiderPresence;
  fleet: FleetStateRepository;
  queue: MutationQueue;
  broadcaster: FleetBroadcaster;
  audit: AuditService;
}

/** Admin management of the courier registry (Mongo) kept in sync with live state (Redis). */
export class RiderRegistryUseCases {
  constructor(private readonly d: RiderRegistryDeps) {}

  async list() {
    const [profiles, snap] = await Promise.all([this.d.profiles.list(), this.d.fleet.snapshot()]);
    const live = new Map(snap.riders.map((r) => [r.id, r]));
    return profiles.map((p) => {
      const r = live.get(p.riderId);
      return {
        ...p,
        live: r
          ? { status: r.status, stops: r.route.length, position: r.position, lockedStopId: r.lockedStopId }
          : { status: 'OFFLINE', stops: 0, position: null, lockedStopId: null },
      };
    });
  }

  async create(actor: AuthenticatedUser, input: CreateRiderInput): Promise<PublicRiderProfile> {
    const email = normalizeEmail(input.email);
    if (await this.d.profiles.findByEmail(email)) throw new ConflictError('A rider with this email already exists');
    const riderId = nextCode('R', await this.d.profiles.lastRiderCode());
    const profile = await this.d.profiles.create({
      riderId,
      name: input.name,
      email,
      phone: input.phone,
      passwordHash: await this.d.hasher.hash(input.password),
      vehicleType: input.vehicleType,
      capacityKg: input.capacityKg ?? DEFAULT_CAPACITY_KG[input.vehicleType],
      active: true,
    });
    await this.d.audit.record(actor, 'rider.create', riderId, { name: input.name, email, capacityKg: profile.capacityKg });
    return profile;
  }

  async update(actor: AuthenticatedUser, riderId: string, patch: UpdateRiderInput): Promise<PublicRiderProfile> {
    const { password, ...rest } = patch;
    const update: Record<string, unknown> = { ...rest };
    if (password) update.passwordHash = await this.d.hasher.hash(password);
    const profile = await this.d.profiles.update(riderId, update);
    if (!profile) throw new NotFoundError('Rider');
    if (patch.active === false) await this.d.presence.goOffline(riderId);
    if (patch.capacityKg !== undefined || patch.name !== undefined) {
      await this.d.queue.run(`rider:update-profile ${riderId}`, async () => {
        const live = await this.d.fleet.getRider(riderId);
        if (!live) return;
        const { position: _p, ...state } = live;
        await this.d.fleet.mutate({ riders: [{ ...state, capacityKg: profile.capacityKg, name: profile.name }] });
      });
    }
    await this.d.audit.record(actor, 'rider.update', riderId, { ...rest, passwordChanged: !!password });
    this.d.broadcaster.schedule();
    return profile;
  }

  async delete(actor: AuthenticatedUser, riderId: string): Promise<void> {
    if (!(await this.d.profiles.get(riderId))) throw new NotFoundError('Rider');
    await this.d.presence.goOffline(riderId);
    await this.d.queue.run(`rider:remove ${riderId}`, () => this.d.fleet.mutate({ removeRiderIds: [riderId] }));
    await this.d.profiles.delete(riderId);
    await this.d.audit.record(actor, 'rider.delete', riderId);
    this.d.broadcaster.schedule();
  }
}
