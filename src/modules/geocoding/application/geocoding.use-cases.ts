import type { Logger } from '../../../shared/application/ports';
import { DomainError, NotFoundError } from '../../../shared/domain/errors';
import { type Coordinate, insideLagos } from '../../../shared/domain/geo';
import { dedupe, keepServiceable, MAX_SUGGESTIONS, MIN_QUERY_LENGTH, normalizeQuery, type Place } from '../domain/place';
import type { GeocodingProvider } from './ports';

const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 500;

/** Small in-memory TTL cache: typing the same prefix twice costs nothing (and no API quota). */
class TtlCache<T> {
  private map = new Map<string, { at: number; value: T }>();
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T): void {
    if (this.map.size >= CACHE_MAX) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, { at: Date.now(), value });
  }
}

/** Address autocomplete for the dispatch console, restricted to the Lagos service area. */
export class GeocodingUseCases {
  private readonly searches = new TtlCache<Place[]>();
  private readonly reverses = new TtlCache<Place | null>();

  constructor(
    private readonly provider: GeocodingProvider,
    private readonly logger: Logger,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  async search(rawQuery: string, near: Coordinate | null, sessionToken: string | null): Promise<Place[]> {
    const query = normalizeQuery(rawQuery);
    if (query.length < MIN_QUERY_LENGTH) return [];
    // ~1 km bias buckets so nearby searches share the cache
    const bias = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : '-';
    const key = `${query.toLowerCase()}|${bias}`;
    const cached = this.searches.get(key);
    if (cached) {
      this.logger.trace('geocode: address search (cache hit)', { query, results: cached.length });
      return cached;
    }
    try {
      const places = dedupe(keepServiceable(await this.provider.search(query, near, sessionToken))).slice(0, MAX_SUGGESTIONS);
      this.logger.debug('geocode: address search', { provider: this.provider.name, query, results: places.length });
      this.searches.set(key, places);
      return places;
    } catch (err) {
      this.logger.warn('address search failed', { provider: this.provider.name, err: String(err) });
      throw new DomainError('Address search is unavailable right now; you can still click the map', 'GEOCODER_UNAVAILABLE', 503);
    }
  }

  async resolve(placeId: string, sessionToken: string | null): Promise<Place> {
    const place = await this.provider.resolve(placeId, sessionToken).catch(() => null);
    if (!place?.location) throw new NotFoundError('Address');
    if (!insideLagos(place.location)) throw new DomainError('That address is outside the Lagos service area', 'OUT_OF_AREA');
    return place;
  }

  async reverse(point: Coordinate): Promise<Place | null> {
    const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
    const cached = this.reverses.get(key);
    if (cached !== undefined) return cached;
    const place = await this.provider.reverse(point).catch((err) => {
      this.logger.warn('reverse geocode failed', { provider: this.provider.name, err: String(err) });
      return null;
    });
    // keep the exact clicked point: the address is a label, the pin stays where the dispatcher put it
    const result = place ? { ...place, location: point } : null;
    this.reverses.set(key, result);
    return result;
  }
}
