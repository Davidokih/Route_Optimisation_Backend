import type { Coordinate } from '../../../shared/domain/geo';
import type { CellTraffic } from '../domain/fleet-traffic';
import type { NavRoute } from '../domain/nav-route';

/** Road routing engine with turn-by-turn steps (OSRM, Mapbox Directions...). */
export interface DirectionsProvider {
  readonly name: NavRoute['source'];
  /** Up to 3 drivable alternatives, fastest first by the engine's own estimate. */
  routes(from: Coordinate, to: Coordinate, heading: number | null): Promise<NavRoute[]>;
}

/** Fleet speed observations per grid cell. */
export interface TrafficStore {
  record(cell: string, speedKmh: number, at: number): Promise<void>;
  get(cells: string[], at: number): Promise<Map<string, CellTraffic>>;
  /** Cells with fresh live observations (for the traffic overlay). */
  liveCells(at: number, limit: number): Promise<Array<{ cell: string; speedKmh: number; samples: number }>>;
}
