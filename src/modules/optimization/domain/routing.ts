import type { Coordinate } from '../../../shared/domain/geo';
import type { Priority, StopType } from '../../fleet/domain';

/** Planning parameters the routing rules need (a subset of the system configuration). */
export interface PlanningParams {
  serviceTimeS: number;
  penaltyRatio: number;
  expressMultiplier: number;
  solverTimeLimitMs: number;
  congestionMultiplier: number;
  firstSolutionStrategy: string;
}

/** Domain view of the OCVRPTW problem handed to any route-planning engine. */
export interface ProblemRider {
  riderId: string;
  origin: Coordinate;
  capacityKg: number;
  loadKg: number;
  availableInS: number;
}

export interface ProblemStop {
  stopId: string;
  orderId: string;
  type: StopType;
  location: Coordinate;
  weightKg: number;
  deadlineS: number;
  priority: Priority;
  serviceS: number;
  forcedRiderId: string | null;
}

/**
 * REPLACE: rolling-horizon re-optimization of every unstarted stop (locked legs kept).
 * APPEND : static baseline; existing routes are frozen and new orders appended.
 */
export type PlanMode = 'REPLACE' | 'APPEND';

export interface RoutingProblem {
  mode: PlanMode;
  riders: ProblemRider[];
  stops: ProblemStop[];
  penaltyRatio: number;
  expressMultiplier: number;
  timeLimitMs: number;
  congestionMultiplier: number;
  firstSolution: string;
}

export interface PlannedStop {
  stopId: string;
  etaS?: number;
  lateS?: number;
}

export interface PlannedRoute {
  riderId: string;
  stops: PlannedStop[];
}

export interface RoutePlan {
  routes: PlannedRoute[];
  unassigned: string[];
  distanceM?: number;
  lateS?: number;
  solveMs?: number;
  matrixSource?: string;
}
