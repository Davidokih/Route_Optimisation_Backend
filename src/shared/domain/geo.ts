export interface Coordinate {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineM(a: Coordinate, b: Coordinate): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * Lightweight in-process travel-time estimator used for sub-5ms triage, delay
 * detection and the greedy fallback. Mirrors Route_calculator's haversine fallback
 * (road detour factor x average Lagos courier speed).
 */
export class TravelEstimator {
  constructor(
    private readonly speedKmh = 22,
    private readonly detourFactor = 1.35,
    private readonly congestion = 1,
  ) {}

  distanceM(a: Coordinate, b: Coordinate): number {
    return haversineM(a, b) * this.detourFactor;
  }

  durationS(a: Coordinate, b: Coordinate): number {
    return (this.distanceM(a, b) / (this.speedKmh / 3.6)) * this.congestion;
  }

  withCongestion(multiplier: number): TravelEstimator {
    return new TravelEstimator(this.speedKmh, this.detourFactor, multiplier);
  }
}

/** Lagos metropolitan bounding box from thesis section 1.6. */
export const LAGOS_BBOX = { minLat: 6.4, maxLat: 6.7, minLng: 3.1, maxLng: 3.65 } as const;

export function insideLagos(c: Coordinate): boolean {
  return c.lat >= LAGOS_BBOX.minLat && c.lat <= LAGOS_BBOX.maxLat && c.lng >= LAGOS_BBOX.minLng && c.lng <= LAGOS_BBOX.maxLng;
}
