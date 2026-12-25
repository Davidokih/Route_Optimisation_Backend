import type { Coordinate, TravelEstimator } from '../../../shared/domain/geo';
import type { RouteStop } from './rider';

/** Estimated seconds to drive the whole route from `from`, including service dwell. */
export function remainingRouteS(
  from: Coordinate,
  route: RouteStop[],
  estimator: TravelEstimator,
  serviceS: number,
): number {
  let t = 0;
  let cur = from;
  for (const s of route) {
    t += estimator.durationS(cur, s.location) + serviceS;
    cur = s.location;
  }
  return t;
}

/** Annotates each stop with an absolute ETA (epoch ms). */
export function withEtas(
  from: Coordinate,
  route: RouteStop[],
  estimator: TravelEstimator,
  serviceS: number,
  now: number,
): RouteStop[] {
  let t = 0;
  let cur = from;
  return route.map((s) => {
    t += estimator.durationS(cur, s.location);
    const etaMs = now + Math.round(t * 1000);
    t += serviceS;
    cur = s.location;
    return { ...s, etaMs };
  });
}

export function routeDistanceM(from: Coordinate, route: RouteStop[], estimator: TravelEstimator): number {
  let d = 0;
  let cur = from;
  for (const s of route) {
    d += estimator.distanceM(cur, s.location);
    cur = s.location;
  }
  return d;
}

/**
 * Delay trigger (FR3): true when the live estimate of the remaining route overruns
 * the committed plan by more than `threshold` of the planned duration.
 */
export function isDelayed(
  from: Coordinate,
  route: RouteStop[],
  plannedFinishMs: number | null,
  plannedDurationS: number | null,
  estimator: TravelEstimator,
  serviceS: number,
  threshold: number,
  now: number,
): boolean {
  if (!plannedFinishMs || !plannedDurationS || route.length === 0) return false;
  const estFinish = now + remainingRouteS(from, route, estimator, serviceS) * 1000;
  return estFinish - plannedFinishMs > threshold * plannedDurationS * 1000;
}
