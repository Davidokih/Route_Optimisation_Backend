import type { Order, RiderView } from '../../fleet/domain';
import type { RoutingProblem } from './routing';

export type RebaseVerdict = { ok: true } | { ok: false; reason: string };

/** Lifecycle phase of an order as far as a plan is concerned. */
const phase = (o: Order) => (o.status === 'IN_TRANSIT' ? 'CARRIED' : o.status === 'PENDING' || o.status === 'ASSIGNED' ? 'UNSTARTED' : 'CLOSED');

/**
 * Conflict analysis for optimistic concurrency (FR4).
 *
 * A plan computed at version V is *stale* when the store moved past V. It is only
 * truly *conflicting* when something it depends on changed: a rider's locked leg,
 * a rider going offline, or an order in the plan being picked up / completed /
 * cancelled. Purely additive mutations (new orders, GPS-only updates) do not
 * invalidate it: those orders simply wait for the next batch.
 */
export function canRebasePlan(
  problem: RoutingProblem,
  before: { riders: RiderView[]; orders: Order[] },
  after: { riders: RiderView[]; orders: Order[] },
): RebaseVerdict {
  const ridersBefore = new Map(before.riders.map((r) => [r.id, r]));
  const ridersAfter = new Map(after.riders.map((r) => [r.id, r]));
  for (const pr of problem.riders) {
    const b = ridersBefore.get(pr.riderId);
    const a = ridersAfter.get(pr.riderId);
    if (!a || a.status === 'OFFLINE') return { ok: false, reason: `rider ${pr.riderId} went offline` };
    if ((b?.lockedStopId ?? null) !== a.lockedStopId) return { ok: false, reason: `rider ${pr.riderId} locked leg changed` };
  }

  const ordersBefore = new Map(before.orders.map((o) => [o.id, o]));
  const ordersAfter = new Map(after.orders.map((o) => [o.id, o]));
  for (const orderId of new Set(problem.stops.map((s) => s.orderId))) {
    const b = ordersBefore.get(orderId);
    const a = ordersAfter.get(orderId);
    if (!a) return { ok: false, reason: `order ${orderId} closed` };
    if (b && phase(b) !== phase(a)) return { ok: false, reason: `order ${orderId} ${a.status.toLowerCase()}` };
    if (b && b.riderId !== a.riderId && phase(a) === 'CARRIED') return { ok: false, reason: `order ${orderId} carrier changed` };
  }

  // Routes changed by triage since the snapshot would be silently undone: treat as conflict.
  for (const a of after.riders) {
    const b = ridersBefore.get(a.id);
    const ids = (r?: RiderView) => (r ? r.route.map((s) => s.stopId).join('|') : '');
    if (b && ids(b) !== ids(a) && a.route.some((s) => !problem.stops.some((p) => p.stopId === s.stopId) && s.stopId !== a.lockedStopId)) {
      return { ok: false, reason: `rider ${a.id} route edited concurrently` };
    }
  }
  return { ok: true };
}
