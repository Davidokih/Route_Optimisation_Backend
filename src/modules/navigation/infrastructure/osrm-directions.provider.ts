import type { Coordinate } from '../../../shared/domain/geo';
import type { DirectionsProvider } from '../application/ports';
import type { NavRoute } from '../domain/nav-route';
import { type EngineRoute, fetchJson, mapEngineRoute } from './directions-mapping';

/**
 * OSRM turn-by-turn directions. Uses the self-hosted Lagos graph when OSRM_URL is
 * set (thesis section 3.7), otherwise the public OSRM demo server (fair-use, fine for
 * development and demos). OSRM has no live traffic: fleet traffic is applied on top.
 */
export class OsrmDirectionsProvider implements DirectionsProvider {
  readonly name = 'osrm' as const;

  constructor(private readonly baseUrl = 'https://router.project-osrm.org') {}

  private url(from: Coordinate, to: Coordinate, heading: number | null) {
    const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const params = new URLSearchParams({ alternatives: '3', steps: 'true', overview: 'full', geometries: 'geojson' });
    // start in the direction the rider is already moving (avoids U-turn routes)
    if (heading !== null) params.set('bearings', `${Math.round(heading) % 360},60;`);
    return `${this.baseUrl.replace(/\/$/, '')}/route/v1/driving/${coords}?${params}`;
  }

  async routes(from: Coordinate, to: Coordinate, heading: number | null): Promise<NavRoute[]> {
    let res = await fetchJson<{ code: string; routes?: EngineRoute[] }>(this.url(from, to, heading));
    if (res.code !== 'Ok' && heading !== null) res = await fetchJson(this.url(from, to, null));
    if (res.code !== 'Ok') return [];
    return (res.routes ?? []).slice(0, 3).map((r, i) => mapEngineRoute(r, i, 'osrm'));
  }
}
