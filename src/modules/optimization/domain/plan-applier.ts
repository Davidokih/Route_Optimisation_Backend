import type { TravelEstimator } from '../../../shared/domain/geo';
import {
  finalizeRider,
  lockedStopOf,
  type Order,
  parseStopId,
  type RiderState,
  type RiderView,
  type RouteStop,
  toRouteStop,
} from '../../fleet/domain';
import type { PlanMode, RoutePlan } from './routing';

export interface FleetChanges {
  riders: RiderState[];
  orders: Order[];
}

/**
 * Applies a route plan (from OR-Tools, the greedy fallback or the in-process
 * solver) to the current fleet. Pure: returns the changed riders and orders.
 */
export function applyPlan(
  riders: RiderView[],
  orders: Order[],
  plan: RoutePlan,
  mode: PlanMode,
  problemOrderIds: Set<string>,
  estimator: TravelEstimator,
  serviceS: number,
  now: number,
): FleetChanges {
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const planByRider = new Map(plan.routes.map((r) => [r.riderId, r]));
  const changedRiders: RiderState[] = [];
  const assignedPickups = new Map<string, string>(); // orderId -> riderId

  for (const rider of riders) {
    const planned = planByRider.get(rider.id);
    if (!planned) {
      for (const s of rider.route) if (s.type === 'PICKUP') assignedPickups.set(s.orderId, rider.id);
      continue;
    }
    const newStops = planned.stops
      .map((ps) => {
        const o = orderById.get(parseStopId(ps.stopId).orderId);
        return o ? toRouteStop(o, ps.stopId) : null;
      })
      .filter((s): s is RouteStop => s !== null);

    let route: RouteStop[];
    if (mode === 'APPEND') {
      route = [...rider.route, ...newStops];
    } else {
      const locked = lockedStopOf(rider);
      route = locked ? [locked, ...newStops.filter((s) => s.stopId !== locked.stopId)] : newStops;
    }
    for (const s of route) if (s.type === 'PICKUP') assignedPickups.set(s.orderId, rider.id);
    changedRiders.push(finalizeRider(rider, route, estimator, serviceS, now));
  }

  const changedOrders: Order[] = [];
  for (const o of orders) {
    if (o.status !== 'PENDING' && o.status !== 'ASSIGNED') {
      if (problemOrderIds.has(o.id) && !o.optimized) changedOrders.push({ ...o, optimized: true });
      continue;
    }
    const riderId = assignedPickups.get(o.id) ?? null;
    const status = riderId ? 'ASSIGNED' : 'PENDING';
    const optimized = o.optimized || problemOrderIds.has(o.id);
    if (riderId !== o.riderId || status !== o.status || optimized !== o.optimized) {
      changedOrders.push({ ...o, riderId, status, optimized });
    }
  }
  return { riders: changedRiders, orders: changedOrders };
}
