import type { Coordinate } from '../../../shared/domain/geo';
import type { Place } from '../domain/place';

/** An address search provider (Google Places, Mapbox, OpenStreetMap/Photon...). */
export interface GeocodingProvider {
  readonly name: Place['source'];
  /** Autocomplete suggestions for partial text, biased towards `near`. */
  search(query: string, near: Coordinate | null, sessionToken: string | null): Promise<Place[]>;
  /** Coordinates for a suggestion that came without them. */
  resolve(placeId: string, sessionToken: string | null): Promise<Place | null>;
  /** Nearest address for a point clicked on the map. */
  reverse(point: Coordinate): Promise<Place | null>;
}
