import type { Coordinate } from '../../../shared/domain/geo';
import type { GeocodingProvider } from '../application/ports';
import type { Place } from '../domain/place';
import { fetchJson, LAGOS_BOUNDS } from './http';

interface MapboxFeature {
  id: string;
  properties: {
    mapbox_id: string;
    name: string;
    full_address?: string;
    place_formatted?: string;
    coordinates: { latitude: number; longitude: number };
  };
}

/** Mapbox Geocoding v6 (free tier: 100k requests/month). */
export class MapboxGeocodingProvider implements GeocodingProvider {
  readonly name = 'mapbox' as const;

  constructor(private readonly token: string) {}

  private toPlace(f: MapboxFeature): Place {
    const p = f.properties;
    return {
      id: `mapbox:${p.mapbox_id}`,
      name: p.name,
      area: p.place_formatted ?? '',
      label: p.full_address ?? [p.name, p.place_formatted].filter(Boolean).join(', '),
      location: { lat: p.coordinates.latitude, lng: p.coordinates.longitude },
      source: 'mapbox',
    };
  }

  async search(query: string, near: Coordinate | null): Promise<Place[]> {
    const b = LAGOS_BOUNDS;
    const params = new URLSearchParams({
      q: query, autocomplete: 'true', country: 'ng', language: 'en', limit: '8',
      bbox: `${b.west},${b.south},${b.east},${b.north}`, access_token: this.token,
    });
    if (near) params.set('proximity', `${near.lng},${near.lat}`);
    const res = await fetchJson<{ features: MapboxFeature[] }>(`https://api.mapbox.com/search/geocode/v6/forward?${params}`);
    return res.features.map((f) => this.toPlace(f));
  }

  async resolve(): Promise<Place | null> {
    return null; // Mapbox suggestions already carry coordinates
  }

  async reverse(point: Coordinate): Promise<Place | null> {
    const params = new URLSearchParams({ longitude: String(point.lng), latitude: String(point.lat), language: 'en', limit: '1', access_token: this.token });
    const res = await fetchJson<{ features: MapboxFeature[] }>(`https://api.mapbox.com/search/geocode/v6/reverse?${params}`);
    return res.features[0] ? this.toPlace(res.features[0]) : null;
  }
}
