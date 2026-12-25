import type { Coordinate } from '../../../shared/domain/geo';
import type { GeocodingProvider } from '../application/ports';
import type { Place } from '../domain/place';
import { fetchJson, join, LAGOS_BOUNDS } from './http';

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
  };
}

/**
 * Free OpenStreetMap geocoder (photon.komoot.io), no key required. Coverage of
 * Lagos streets is good; house numbers and small businesses are patchier than Google.
 */
export class PhotonGeocodingProvider implements GeocodingProvider {
  readonly name = 'osm' as const;

  constructor(private readonly baseUrl = 'https://photon.komoot.io') {}

  private toPlace(f: PhotonFeature): Place {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    const street = join(p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street);
    const name = p.name ?? street ?? 'Unnamed location';
    const area = join(p.name && street !== p.name ? street : undefined, p.district ?? p.locality, p.city, p.county, p.state);
    return { id: `osm:${p.osm_type}${p.osm_id}`, name, area, label: join(name, area), location: { lat, lng }, source: 'osm' };
  }

  async search(query: string, near: Coordinate | null): Promise<Place[]> {
    const b = LAGOS_BOUNDS;
    const params = new URLSearchParams({ q: query, limit: '10', lang: 'en', bbox: `${b.west},${b.south},${b.east},${b.north}` });
    if (near) {
      params.set('lat', String(near.lat));
      params.set('lon', String(near.lng));
    }
    const res = await fetchJson<{ features: PhotonFeature[] }>(`${this.baseUrl}/api/?${params}`, {
      headers: { 'user-agent': 'route-optimization-dispatch/1.0' },
    });
    return res.features.filter((f) => !f.properties.state || f.properties.state === 'Lagos').map((f) => this.toPlace(f));
  }

  async resolve(): Promise<Place | null> {
    return null; // Photon suggestions already carry coordinates
  }

  async reverse(point: Coordinate): Promise<Place | null> {
    const params = new URLSearchParams({ lat: String(point.lat), lon: String(point.lng), limit: '1', lang: 'en' });
    const res = await fetchJson<{ features: PhotonFeature[] }>(`${this.baseUrl}/reverse?${params}`, {
      headers: { 'user-agent': 'route-optimization-dispatch/1.0' },
    });
    return res.features[0] ? this.toPlace(res.features[0]) : null;
  }
}
