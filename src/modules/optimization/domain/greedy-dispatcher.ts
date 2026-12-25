import type { Coordinate, TravelEstimator } from '../../../shared/domain/geo';
import type { PlannedRoute, ProblemRider, ProblemStop, RoutePlan, RoutingProblem } from './routing';

interface WorkingRoute {
  rider: ProblemRider;
  stops: ProblemStop[];
}

function endOf(w: WorkingRoute): Coordinate {
  return w.stops.length ? w.stops[w.stops.length - 1].location : w.rider.origin;
}

/** Peak on-board load along the route (pickups add, dropoffs remove). */
function peakLoad(w: WorkingRoute): number {
  let load = w.rider.loadKg;
  let peak = load;
  for (const s of w.stops) {
    load += s.type === 'PICKUP' ? s.weightKg : -s.weightKg;
    peak = Math.max(peak, load);
  }
  return peak;
}

/**
 * In-memory nearest-neighbour greedy heuristic (circuit-breaker fallback and the
 * GREEDY baseline). Keeps each rider's current stop order to avoid route
 * nervousness, then appends every unrouted order to the rider whose route end is
 * closest to the pickup and that still has parcel capacity. Runs in O(orders x riders).
 */
export function greedyPlan(
  problem: RoutingProblem,
  currentRoutes: Map<string, string[]>,
  estimator: TravelEstimator,
): RoutePlan {
  const stopById = new Map(problem.stops.map((s) => [s.stopId, s]));
  const placed = new Set<string>();
  const routes: WorkingRoute[] = problem.riders.map((rider) => {
    const kept = (currentRoutes.get(rider.riderId) ?? [])
      .map((id) => stopById.get(id))
      .filter((s): s is ProblemStop => !!s && (!s.forcedRiderId || s.forcedRiderId === rider.riderId));
    // keep pickup/dropoff pairs intact: drop a kept dropoff whose pickup is free but elsewhere
    const keptIds = new Set(kept.map((s) => s.stopId));
    const consistent = kept.filter(
      (s) => s.type === 'PICKUP' || s.forcedRiderId || keptIds.has(`${s.orderId}:P`),
    );
    consistent.forEach((s) => placed.add(s.stopId));
    return { rider, stops: consistent };
  });
  const byRider = new Map(routes.map((w) => [w.rider.riderId, w]));

  // Forced dropoffs (parcels on board) that are not yet on their carrier's route.
  for (const s of problem.stops) {
    if (s.forcedRiderId && !placed.has(s.stopId)) {
      const w = byRider.get(s.forcedRiderId);
      if (w) {
        w.stops.push(s);
        placed.add(s.stopId);
      }
    }
  }

  // Remaining free orders, most urgent first.
  const freeOrders = new Map<string, { p?: ProblemStop; d?: ProblemStop }>();
  for (const s of problem.stops) {
    if (placed.has(s.stopId) || s.forcedRiderId) continue;
    const entry = freeOrders.get(s.orderId) ?? {};
    if (s.type === 'PICKUP') entry.p = s;
    else entry.d = s;
    freeOrders.set(s.orderId, entry);
  }
  const queue = [...freeOrders.values()]
    .filter((e) => e.p && e.d)
    .sort((a, b) => a.d!.deadlineS - b.d!.deadlineS);

  const unassigned: string[] = [];
  for (const { p, d } of queue) {
    let best: WorkingRoute | null = null;
    let bestDist = Infinity;
    for (const w of routes) {
      if (peakLoad(w) + p!.weightKg > w.rider.capacityKg) continue;
      const dist = estimator.distanceM(endOf(w), p!.location);
      if (dist < bestDist) {
        bestDist = dist;
        best = w;
      }
    }
    if (!best) {
      unassigned.push(p!.stopId, d!.stopId);
      continue;
    }
    best.stops.push(p!, d!);
  }

  let distanceM = 0;
  let lateS = 0;
  const planned: PlannedRoute[] = routes.map((w) => {
    let t = w.rider.availableInS;
    let cur = w.rider.origin;
    const stops = w.stops.map((s) => {
      distanceM += estimator.distanceM(cur, s.location);
      t += estimator.durationS(cur, s.location);
      const late = s.type === 'DROPOFF' ? Math.max(0, Math.round(t - s.deadlineS)) : 0;
      lateS += late;
      const eta = Math.round(t);
      t += s.serviceS;
      cur = s.location;
      return { stopId: s.stopId, etaS: eta, lateS: late };
    });
    return { riderId: w.rider.riderId, stops };
  });

  return { routes: planned, unassigned, distanceM: Math.round(distanceM), lateS };
}
