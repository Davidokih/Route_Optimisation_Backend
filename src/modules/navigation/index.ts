import type { DirectionsProvider } from './application/ports';
import { MapboxDirectionsProvider } from './infrastructure/mapbox-directions.provider';
import { OsrmDirectionsProvider } from './infrastructure/osrm-directions.provider';

export { type DirectionsResult, NavigationUseCases, type RerouteResult } from './application/navigation.use-cases';
export type { DirectionsProvider, TrafficStore } from './application/ports';
export * from './domain/fleet-traffic';
export * from './domain/nav-route';
export { MapboxDirectionsProvider, OsrmDirectionsProvider };
export { RedisTrafficStore } from './infrastructure/redis-traffic.store';
export { navigationRoutes } from './presentation/navigation.routes';

/** Mapbox (live traffic from all road users) when a token is set, otherwise OSRM. */
export function selectDirectionsProvider(keys: { mapboxToken?: string; osrmUrl?: string }): DirectionsProvider {
  if (keys.mapboxToken) return new MapboxDirectionsProvider(keys.mapboxToken);
  return new OsrmDirectionsProvider(keys.osrmUrl);
}
