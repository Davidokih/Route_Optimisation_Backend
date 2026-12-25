import type { Order } from '../domain/order';
import type { RiderPosition, RiderState, RiderView } from '../domain/rider';

export interface FleetSnapshot {
  version: number;
  riders: RiderView[];
  orders: Order[]; // open orders only
}

export interface FleetMutation {
  riders?: RiderState[];
  orders?: Order[]; // terminal statuses (COMPLETED/CANCELLED) leave the open set
  removeRiderIds?: string[];
}

export interface CommitResult {
  committed: boolean;
  version: number;
}

/** Authoritative live fleet state (implemented over Redis). */
export interface FleetStateRepository {
  snapshot(): Promise<FleetSnapshot>;
  getVersion(): Promise<number>;
  getRider(id: string): Promise<RiderView | null>;
  getOrder(id: string): Promise<Order | null>;
  /**
   * Atomically applies the mutation and increments state_version.
   * With `expectedVersion`, commits only if the current version still matches
   * (optimistic monotonic versioning, FR4); otherwise nothing is written.
   */
  mutate(mutation: FleetMutation, expectedVersion?: number): Promise<CommitResult>;
  updatePosition(riderId: string, position: RiderPosition, bumpVersion: boolean): Promise<void>;
  getPosition(riderId: string): Promise<RiderPosition | null>;
  saveMeta(meta: Record<string, string | number>): Promise<void>;
  clearOrders(): Promise<void>;
  resetOdometers(): Promise<void>;
  ping(): Promise<number>;
}
