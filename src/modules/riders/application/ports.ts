import type { PublicRiderProfile, RiderProfile } from '../domain/rider-profile';

export interface RiderProfileRepository {
  list(): Promise<PublicRiderProfile[]>;
  get(riderId: string): Promise<RiderProfile | null>;
  findByEmail(email: string): Promise<RiderProfile | null>;
  create(p: Omit<RiderProfile, 'createdAt' | 'lastLoginAt'>): Promise<PublicRiderProfile>;
  update(riderId: string, patch: Partial<Omit<RiderProfile, 'riderId' | 'createdAt'>>): Promise<PublicRiderProfile | null>;
  delete(riderId: string): Promise<boolean>;
  lastRiderCode(): Promise<string | null>;
}

/** What the registry needs from live tracking (implemented by the tracking module). */
export interface RiderPresence {
  goOffline(riderId: string): Promise<void>;
}
