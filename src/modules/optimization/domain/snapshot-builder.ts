import type { TravelEstimator } from '../../../shared/domain/geo';
import { activeRiders, lockedStopOf, type Order, remainingRouteS, type RiderView, stopId } from '../../fleet/domain';
import type { PlanMode, PlanningParams, ProblemRider, ProblemStop, RoutingProblem } from './routing';

/**
 * Builds the solver snapshot (thesis 3.6.1, steps 1 & 4).
 *
 * REPLACE mode: each rider's committed IN_TRANSIT leg is preserved and becomes the
 * routing origin; every other unstarted stop is free to be re-sequenced or moved.
 * APPEND mode: riders start where their frozen route ends; only brand-new orders.
 */
export function buildRoutingProblem(
  riders: RiderView[],
  orders: Order[],
  cfg: PlanningParams,
  estimator: TravelEstimator,
  now: number,
  mode: PlanMode,
): RoutingProblem {
  const active = activeRiders(riders);
  const activeIds = new Set(active.map((r) => r.id));
  const lockedBy = new Map<string, string>(); // stopId -> riderId
  for (const r of active) if (r.lockedStopId) lockedBy.set(r.lockedStopId, r.id);

  const problemRiders: ProblemRider[] = active.map((r) => {
    const pos = r.position!.location;
    if (mode === 'APPEND') {
      const last = r.route[r.route.length - 1];
      return {
        riderId: r.id,
        origin: last ? last.location : pos,
        capacityKg: r.capacityKg,
        loadKg: 0, // every pickup on a frozen route has its dropoff on it too
        availableInS: Math.round(remainingRouteS(pos, r.route, estimator, cfg.serviceTimeS)),
      };
    }
    const locked = lockedStopOf(r);
    let load = orders
      .filter((o) => o.status === 'IN_TRANSIT' && o.riderId === r.id)
      .reduce((sum, o) => sum + o.weightKg, 0);
    if (locked) load += locked.type === 'PICKUP' ? locked.weightKg : -locked.weightKg;
    return {
      riderId: r.id,
      origin: locked ? locked.location : pos,
      capacityKg: r.capacityKg,
      loadKg: Math.max(0, load),
      availableInS: locked ? Math.round(estimator.durationS(pos, locked.location) + cfg.serviceTimeS) : 0,
    };
  });

  const stops: ProblemStop[] = [];
  const push = (o: Order, type: 'PICKUP' | 'DROPOFF', forcedRiderId: string | null) =>
    stops.push({
      stopId: stopId(o.id, type),
      orderId: o.id,
      type,
      location: type === 'PICKUP' ? o.pickup : o.dropoff,
      weightKg: o.weightKg,
      deadlineS: Math.round((o.slaDeadline - now) / 1000),
      priority: o.priority,
      serviceS: cfg.serviceTimeS,
      forcedRiderId,
    });

  for (const o of orders) {
    const p = stopId(o.id, 'PICKUP');
    const d = stopId(o.id, 'DROPOFF');
    if (mode === 'APPEND') {
      if (o.status === 'PENDING' && !o.riderId) {
        push(o, 'PICKUP', null);
        push(o, 'DROPOFF', null);
      }
      continue;
    }
    if (o.status === 'IN_TRANSIT') {
      if (o.riderId && activeIds.has(o.riderId) && !lockedBy.has(d)) push(o, 'DROPOFF', o.riderId);
    } else if (o.status === 'PENDING' || o.status === 'ASSIGNED') {
      const lockingRider = lockedBy.get(p);
      if (lockingRider) {
        push(o, 'DROPOFF', lockingRider);
      } else {
        push(o, 'PICKUP', null);
        push(o, 'DROPOFF', null);
      }
    }
  }

  return {
    mode,
    riders: problemRiders,
    stops,
    penaltyRatio: cfg.penaltyRatio,
    expressMultiplier: cfg.expressMultiplier,
    timeLimitMs: cfg.solverTimeLimitMs,
    congestionMultiplier: cfg.congestionMultiplier,
    firstSolution: cfg.firstSolutionStrategy,
  };
}
