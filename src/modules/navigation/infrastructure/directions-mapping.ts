import type { Coordinate } from '../../../shared/domain/geo';
import { type Congestion, instructionFor, type NavRoute, type NavStep } from '../domain/nav-route';

/** OSRM and Mapbox Directions share this response shape. */
export interface EngineStep {
  name?: string;
  ref?: string;
  distance: number;
  duration: number;
  maneuver: { type: string; modifier?: string; location: [number, number]; exit?: number };
}

export interface EngineRoute {
  distance: number;
  duration: number;
  geometry: { coordinates: Array<[number, number]> };
  legs: Array<{ summary?: string; steps: EngineStep[]; annotation?: { congestion?: string[] } }>;
}

const CONGESTION: Record<string, Congestion> = { low: 'free', moderate: 'moderate', heavy: 'heavy', severe: 'severe', unknown: 'unknown' };

export function mapEngineRoute(r: EngineRoute, index: number, source: NavRoute['source']): NavRoute {
  const geometry: Coordinate[] = r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  const leg = r.legs[0];
  const steps: NavStep[] = (leg?.steps ?? []).map((s) => {
    const name = s.name || s.ref || '';
    return {
      instruction: instructionFor(s.maneuver.type, s.maneuver.modifier, name, s.maneuver.exit),
      type: s.maneuver.type,
      modifier: s.maneuver.modifier,
      name,
      location: { lat: s.maneuver.location[1], lng: s.maneuver.location[0] },
      distanceM: Math.round(s.distance),
      durationS: Math.round(s.duration),
      roundaboutExit: s.maneuver.exit,
    };
  });
  const segments = Math.max(0, geometry.length - 1);
  const raw = leg?.annotation?.congestion ?? [];
  const congestion: Congestion[] = Array.from({ length: segments }, (_, i) => CONGESTION[raw[i] ?? 'unknown'] ?? 'unknown');
  const summary = (leg?.summary ?? '').split(',')[0]?.trim() || steps.find((s) => s.name)?.name || `Route ${index + 1}`;
  return {
    id: `${source}-${index}-${Math.round(r.distance)}-${Math.round(r.duration)}`,
    geometry,
    steps,
    distanceM: Math.round(r.distance),
    baseDurationS: Math.round(r.duration),
    durationS: Math.round(r.duration),
    congestion,
    summary,
    source,
    fleetCoverage: 0,
  };
}

export async function fetchJson<T>(url: string, timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'route-optimization-dispatch/1.0' } });
    const body = (await res.json().catch(() => ({}))) as T & { code?: string; message?: string };
    if (!res.ok && body.code !== 'NoRoute') throw new Error(`HTTP ${res.status}: ${body.message ?? body.code ?? ''}`);
    return body;
  } finally {
    clearTimeout(timer);
  }
}
