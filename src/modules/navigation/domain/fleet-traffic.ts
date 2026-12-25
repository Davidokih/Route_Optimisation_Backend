import { type Coordinate, haversineM } from '../../../shared/domain/geo';
import type { Congestion, NavRoute } from './nav-route';

/**
 * Fleet-learned traffic ("crowd-sourced" from our own riders' GPS).
 *
 * The city is split into ~165 m grid cells. Every telemetry ping updates the cell
 * the rider is in with the speed they are actually doing. Two estimates are kept:
 *  - live: decays within minutes - current congestion;
 *  - historical per hour of day - how fast riders usually get through that cell,
 *    i.e. the roads other riders found fastest at this time.
 */
export const CELL_DEG = 0.0015;

export function cellOf(c: Coordinate): string {
  return `${Math.floor(c.lat / CELL_DEG)}:${Math.floor(c.lng / CELL_DEG)}`;
}

export function cellCenter(key: string): Coordinate {
  const [a, b] = key.split(':').map(Number);
  return { lat: (a + 0.5) * CELL_DEG, lng: (b + 0.5) * CELL_DEG };
}

export interface CellSpeed {
  /** km/h; exponentially weighted. */
  speedKmh: number;
  samples: number;
  updatedAt: number;
}

export interface CellTraffic {
  live?: CellSpeed;
  historical?: CellSpeed;
}

/** Rider speeds below this are treated as waiting at a stop, not traffic. */
export const MIN_MOVING_KMH = 2;
/** GPS glitches above this are ignored. */
export const MAX_PLAUSIBLE_KMH = 120;
export const LIVE_TTL_MS = 15 * 60_000;
export const MIN_SAMPLES = 2;

export function isUsableSample(speedKmh: number): boolean {
  return Number.isFinite(speedKmh) && speedKmh >= MIN_MOVING_KMH && speedKmh <= MAX_PLAUSIBLE_KMH;
}

/** Exponentially weighted update (alpha = weight of the new sample). */
export function blend(prev: CellSpeed | undefined, speedKmh: number, at: number, alpha: number): CellSpeed {
  if (!prev) return { speedKmh, samples: 1, updatedAt: at };
  return { speedKmh: prev.speedKmh * (1 - alpha) + speedKmh * alpha, samples: prev.samples + 1, updatedAt: at };
}

/** Best known speed for a cell: fresh live data first, then this hour's history. */
export function observedSpeed(t: CellTraffic | undefined, now: number): { speedKmh: number; live: boolean } | null {
  if (t?.live && t.live.samples >= MIN_SAMPLES && now - t.live.updatedAt <= LIVE_TTL_MS) return { speedKmh: t.live.speedKmh, live: true };
  if (t?.historical && t.historical.samples >= MIN_SAMPLES) return { speedKmh: t.historical.speedKmh, live: false };
  return null;
}

/** Congestion = observed speed relative to the road's expected (engine) speed. */
export function congestionLevel(observedKmh: number, expectedKmh: number): Congestion {
  const ratio = observedKmh / Math.max(expectedKmh, 1);
  if (ratio >= 0.75) return 'free';
  if (ratio >= 0.5) return 'moderate';
  if (ratio >= 0.25) return 'heavy';
  return 'severe';
}

/**
 * Re-estimates a route's travel time with fleet speeds: every geometry segment
 * whose cell has observations uses the riders' speed instead of the engine's.
 */
export function applyFleetTraffic(route: NavRoute, traffic: Map<string, CellTraffic>, now: number): NavRoute {
  const engineKmh = route.distanceM > 0 ? (route.distanceM / Math.max(route.baseDurationS, 1)) * 3.6 : 25;
  let duration = 0;
  let covered = 0;
  const congestion: Congestion[] = [];
  for (let i = 0; i < route.geometry.length - 1; i++) {
    const a = route.geometry[i];
    const b = route.geometry[i + 1];
    const len = haversineM(a, b);
    const obs = observedSpeed(traffic.get(cellOf(a)), now);
    const engine = route.congestion[i] && route.congestion[i] !== 'unknown' ? route.congestion[i] : null;
    if (obs) {
      covered++;
      duration += len / (obs.speedKmh / 3.6);
      congestion.push(obs.live ? congestionLevel(obs.speedKmh, engineKmh) : (engine ?? 'unknown'));
    } else {
      duration += len / (engineKmh / 3.6);
      congestion.push(engine ?? 'unknown');
    }
  }
  return { ...route, durationS: Math.round(duration), congestion, fleetCoverage: covered };
}

/** Reroute only for a meaningful saving: >= 15 % and >= 2 minutes. */
export function isWorthSwitching(currentS: number, alternativeS: number): boolean {
  const saving = currentS - alternativeS;
  return saving >= 120 && saving >= 0.15 * currentS;
}
