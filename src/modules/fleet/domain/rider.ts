import type { Coordinate } from '../../../shared/domain/geo';
import type { StopType } from './order';

export type RiderStatus = 'OFFLINE' | 'IDLE' | 'EN_ROUTE';

export interface RouteStop {
  stopId: string;
  orderId: string;
  type: StopType;
  location: Coordinate;
  weightKg: number;
  etaMs?: number;
  /** Shown to the rider: where to go and who to meet. */
  address?: string;
  customerName?: string;
  priority?: 'EXPRESS' | 'STANDARD';
}

/** Structural rider state (changes bump the fleet state_version). */
export interface RiderState {
  id: string;
  name: string;
  capacityKg: number;
  status: RiderStatus;
  /** Immutable in-transit anchor: the stop the rider is currently driving to. */
  lockedStopId: string | null;
  route: RouteStop[];
  plannedFinishMs: number | null;
  plannedDurationS: number | null;
}

/** High-frequency GPS telemetry, stored separately so it never races structural writes. */
export interface RiderPosition {
  location: Coordinate;
  speedKmh: number;
  heading: number;
  updatedAt: number;
  odometerM: number;
}

export interface RiderView extends RiderState {
  position: RiderPosition | null;
}
