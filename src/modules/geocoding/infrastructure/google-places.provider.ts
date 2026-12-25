import type { Coordinate } from '../../../shared/domain/geo';
import type { GeocodingProvider } from '../application/ports';
import type { Place } from '../domain/place';
import { fetchJson, LAGOS_BOUNDS } from './http';

interface Prediction {
  placePrediction?: {
    placeId: string;
    text: { text: string };
    structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
  };
}

/**
 * Google Places API (New) autocomplete + Geocoding API reverse lookup. The most
 * accurate option for Nigerian addresses and businesses. Suggestions come without
 * coordinates; the chosen one is resolved with a Place Details call. Passing the
 * same session token to both keeps it billed as one autocomplete session.
 */
export class GooglePlacesGeocodingProvider implements GeocodingProvider {
  readonly name = 'google' as const;

  constructor(private readonly apiKey: string) {}

  async search(query: string, near: Coordinate | null, sessionToken: string | null): Promise<Place[]> {
    const b = LAGOS_BOUNDS;
    const body: Record<string, unknown> = {
      input: query,
      includedRegionCodes: ['ng'],
      languageCode: 'en',
      locationRestriction: { rectangle: { low: { latitude: b.south, longitude: b.west }, high: { latitude: b.north, longitude: b.east } } },
    };
    if (near) body.origin = { latitude: near.lat, longitude: near.lng };
    if (sessionToken) body.sessionToken = sessionToken;
    const res = await fetchJson<{ suggestions?: Prediction[] }>('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify(body),
    });
    return (res.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<Prediction['placePrediction']> => !!p)
      .map((p) => ({
        id: `google:${p.placeId}`,
        name: p.structuredFormat?.mainText?.text ?? p.text.text,
        area: p.structuredFormat?.secondaryText?.text ?? '',
        label: p.text.text,
        location: null,
        source: 'google' as const,
      }));
  }

  async resolve(placeId: string, sessionToken: string | null): Promise<Place | null> {
    const id = placeId.replace(/^google:/, '');
    const qs = sessionToken ? `?sessionToken=${encodeURIComponent(sessionToken)}` : '';
    const p = await fetchJson<{ id: string; formattedAddress?: string; displayName?: { text: string }; location?: { latitude: number; longitude: number } }>(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}${qs}`,
      { headers: { 'x-goog-api-key': this.apiKey, 'x-goog-fieldmask': 'id,formattedAddress,displayName,location' } },
    );
    if (!p.location) return null;
    const name = p.displayName?.text ?? p.formattedAddress ?? 'Selected place';
    return {
      id: `google:${p.id}`,
      name,
      area: p.formattedAddress ?? '',
      label: p.formattedAddress && !p.formattedAddress.startsWith(name) ? `${name}, ${p.formattedAddress}` : (p.formattedAddress ?? name),
      location: { lat: p.location.latitude, lng: p.location.longitude },
      source: 'google',
    };
  }

  async reverse(point: Coordinate): Promise<Place | null> {
    const params = new URLSearchParams({ latlng: `${point.lat},${point.lng}`, key: this.apiKey, language: 'en' });
    const res = await fetchJson<{ results: Array<{ place_id: string; formatted_address: string }> }>(
      `https://maps.googleapis.com/maps/api/geocode/json?${params}`,
    );
    const r = res.results[0];
    if (!r) return null;
    const [name, ...rest] = r.formatted_address.split(', ');
    return { id: `google:${r.place_id}`, name, area: rest.join(', '), label: r.formatted_address, location: point, source: 'google' };
  }
}
