import type { TravelEstimator } from '../../../shared/domain/geo';
import { type Order, type RiderView, type RouteStop, toRouteStop } from '../../fleet/domain';

export interface TriageResult {
  riderId: string;
  route: RouteStop[];
  addedSeconds: number;
}

export interface TriageLimits {
  /** Hard wall-clock budget (thesis: sub-5 ms local triage). */
  budgetMs: number;
  /** Only the K riders closest to the pickup are considered. */
  nearestRiders: number;
  /** Riders with longer routes are left to the global OR-Tools batch. */
  maxRouteStops: number;
}

export const DEFAULT_TRIAGE_LIMITS: TriageLimits = { budgetMs: 5, nearestRiders: 5, maxRouteStops: 12 };

interface Evaluation {
  feasible: boolean;
  durationS: number;
  lateDropoffs: Set<string>;
}

function evaluate(
  rider: RiderView,
  route: RouteStop[],
  startLoad: number,
  deadlines: Map<string, number>,
  estimator: TravelEstimator,
  serviceS: number,
  now: number,
): Evaluation {
  let t = 0;
  let load = startLoad;
  let cur = rider.position!.location;
  const lateDropoffs = new Set<string>();
  for (const s of route) {
    t += estimator.durationS(cur, s.location);
    load += s.type === 'PICKUP' ? s.weightKg : -s.weightKg;
    if (load > rider.capacityKg + 1e-9) return { feasible: false, durationS: Infinity, lateDropoffs };
    if (s.type === 'DROPOFF') {
      const deadline = deadlines.get(s.orderId);
      if (deadline !== undefined && now + t * 1000 > deadline) lateDropoffs.add(s.orderId);
    }
    t += serviceS;
    cur = s.location;
  }
  return { feasible: true, durationS: t, lateDropoffs };
}

/**
 * Sub-5ms local insertion triage (thesis 3.6.1, step 2).
 *
 * Tries (pickup, dropoff) insertion positions *after* each candidate rider's locked
 * leg and accepts the cheapest one that keeps capacity feasible, delivers the new
 * parcel within its SLA and makes no previously on-time dropoff late. The search is
 * bounded (nearest riders, short routes, wall-clock budget) so it can never block
 * the Node.js event loop; anything it cannot place waits for the global batch.
 */
export function triageInsertion(
  order: Order,
  riders: RiderView[],
  orders: Order[],
  estimator: TravelEstimator,
  serviceS: number,
  now: number,
  limits: TriageLimits = DEFAULT_TRIAGE_LIMITS,
  clock: () => number = () => performance.now(),
): TriageResult | null {
  const deadlineAt = clock() + limits.budgetMs;
  const deadlines = new Map(orders.map((o) => [o.id, o.slaDeadline]));
  deadlines.set(order.id, order.slaDeadline);
  const pickup = toRouteStop(order, `${order.id}:P`);
  const dropoff = toRouteStop(order, `${order.id}:D`);

  const candidates = riders
    .filter((r) => r.status !== 'OFFLINE' && r.position && r.route.length <= limits.maxRouteStops)
    .map((r) => ({ r, d: estimator.distanceM(r.position!.location, order.pickup) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, limits.nearestRiders)
    .map((x) => x.r);

  let best: TriageResult | null = null;
  for (const rider of candidates) {
    if (clock() > deadlineAt) break;
    const carried = orders
      .filter((o) => o.status === 'IN_TRANSIT' && o.riderId === rider.id)
      .reduce((s, o) => s + o.weightKg, 0);
    if (carried + order.weightKg > rider.capacityKg) continue;

    const base = evaluate(rider, rider.route, carried, deadlines, estimator, serviceS, now);
    if (!base.feasible) continue;
    const firstFree = rider.lockedStopId && rider.route[0]?.stopId === rider.lockedStopId ? 1 : 0;

    for (let i = firstFree; i <= rider.route.length; i++) {
      for (let j = i; j <= rider.route.length; j++) {
        const candidate = [...rider.route];
        candidate.splice(j, 0, dropoff);
        candidate.splice(i, 0, pickup);
        const ev = evaluate(rider, candidate, carried, deadlines, estimator, serviceS, now);
        if (!ev.feasible || ev.lateDropoffs.has(order.id)) continue;
        let breaksSla = false;
        for (const id of ev.lateDropoffs) if (!base.lateDropoffs.has(id)) breaksSla = true;
        if (breaksSla) continue;
        const added = ev.durationS - base.durationS;
        if (!best || added < best.addedSeconds) best = { riderId: rider.id, route: candidate, addedSeconds: added };
      }
    }
  }
  return best;
}
