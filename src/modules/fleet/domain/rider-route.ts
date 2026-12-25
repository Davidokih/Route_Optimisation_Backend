import type { TravelEstimator } from '../../../shared/domain/geo';
import { type Order, parseStopId } from './order';
import type { RiderState, RiderView, RouteStop } from './rider';
import { remainingRouteS, withEtas } from './route-metrics';

export function lockedStopOf(r: RiderView): RouteStop | null {
  return r.lockedStopId ? (r.route.find((s) => s.stopId === r.lockedStopId) ?? null) : null;
}

export function activeRiders(riders: RiderView[]): RiderView[] {
  return riders.filter((r) => r.status !== 'OFFLINE' && r.position !== null);
}

export function toRouteStop(order: Order, stopIdValue: string): RouteStop {
  const { type } = parseStopId(stopIdValue);
  return {
    stopId: stopIdValue,
    orderId: order.id,
    type,
    location: type === 'PICKUP' ? order.pickup : order.dropoff,
    weightKg: order.weightKg,
    address: type === 'PICKUP' ? order.pickupAddress : order.dropoffAddress,
    customerName: order.customerName,
    priority: order.priority,
  };
}

/**
 * Re-derives the in-transit lock, status and planned ETAs after a route changed.
 * The first stop of a non-empty route becomes the rider's committed (locked) leg.
 */
export function finalizeRider(
  rider: RiderView,
  route: RouteStop[],
  estimator: TravelEstimator,
  serviceS: number,
  now: number,
): RiderState {
  const from = rider.position?.location ?? route[0]?.location;
  const timed = from ? withEtas(from, route, estimator, serviceS, now) : route;
  const durationS = from ? remainingRouteS(from, route, estimator, serviceS) : 0;
  const lockedStillThere = rider.lockedStopId && route.some((s) => s.stopId === rider.lockedStopId);
  const lockedStopId = route.length === 0 ? null : lockedStillThere ? rider.lockedStopId : route[0].stopId;
  const { position: _p, ...state } = rider;
  return {
    ...state,
    route: timed,
    lockedStopId,
    status: rider.status === 'OFFLINE' ? 'OFFLINE' : route.length ? 'EN_ROUTE' : 'IDLE',
    plannedFinishMs: route.length ? now + Math.round(durationS * 1000) : null,
    plannedDurationS: route.length ? Math.round(durationS) : null,
  };
}
