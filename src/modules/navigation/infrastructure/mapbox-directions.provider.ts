import type { Coordinate } from '../../../shared/domain/geo';
import type { DirectionsProvider } from '../application/ports';
import type { NavRoute } from '../domain/nav-route';
import { type EngineRoute, fetchJson, mapEngineRoute } from './directions-mapping';

/**
 * Mapbox Directions with the `driving-traffic` profile: durations and per-segment
 * congestion include live traffic from all road users (not just our fleet).
 */
export class MapboxDirectionsProvider implements DirectionsProvider {
  readonly name = 'mapbox' as const;

  constructor(private readonly token: string) {}

  async routes(from: Coordinate, to: Coordinate, heading: number | null): Promise<NavRoute[]> {
    const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const params = new URLSearchParams({
      alternatives: 'true', steps: 'true', overview: 'full', geometries: 'geojson',
      annotations: 'congestion,duration', language: 'en', access_token: this.token,
    });
    if (heading !== null) params.set('bearings', `${Math.round(heading) % 360},60;`);
    const res = await fetchJson<{ code: string; routes?: EngineRoute[] }>(
      `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?${params}`,
    );
    if (res.code !== 'Ok') return [];
    return (res.routes ?? []).slice(0, 3).map((r, i) => mapEngineRoute(r, i, 'mapbox'));
  }
}
