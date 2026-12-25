import { type Coordinate, insideLagos } from '../../../shared/domain/geo';

/** An address suggestion. `location` is missing when the provider needs a second lookup (Google). */
export interface Place {
  id: string;
  /** Main line, e.g. "12 Oyedeji Street". */
  name: string;
  /** Secondary line, e.g. "Alaba, Ojo, Lagos". */
  area: string;
  /** Full single-line address used on the order. */
  label: string;
  location: Coordinate | null;
  source: 'google' | 'mapbox' | 'osm';
}

export const MIN_QUERY_LENGTH = 3;
export const MAX_SUGGESTIONS = 6;

/** Business rule: only addresses inside the Lagos service area are offered. */
export function keepServiceable(places: Place[]): Place[] {
  return places.filter((p) => p.location === null || insideLagos(p.location));
}

/** Removes duplicates that differ only in casing / whitespace of the label. */
export function dedupe(places: Place[]): Place[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const key = p.label.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function normalizeQuery(q: string): string {
  return q.trim().replace(/\s+/g, ' ');
}
