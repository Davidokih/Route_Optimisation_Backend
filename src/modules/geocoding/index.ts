import type { GeocodingProvider } from './application/ports';
import { GooglePlacesGeocodingProvider } from './infrastructure/google-places.provider';
import { MapboxGeocodingProvider } from './infrastructure/mapbox.provider';
import { PhotonGeocodingProvider } from './infrastructure/photon.provider';

export { GeocodingUseCases } from './application/geocoding.use-cases';
export type { GeocodingProvider } from './application/ports';
export { dedupe, keepServiceable, type Place } from './domain/place';
export { GooglePlacesGeocodingProvider, MapboxGeocodingProvider, PhotonGeocodingProvider };
export { geocodingRoutes } from './presentation/geocoding.routes';

/** Most accurate configured provider: Google Places > Mapbox > free OpenStreetMap (Photon). */
export function selectGeocodingProvider(keys: { googleMapsApiKey?: string; mapboxToken?: string }): GeocodingProvider {
  if (keys.googleMapsApiKey) return new GooglePlacesGeocodingProvider(keys.googleMapsApiKey);
  if (keys.mapboxToken) return new MapboxGeocodingProvider(keys.mapboxToken);
  return new PhotonGeocodingProvider();
}
