import type { Clock, Logger } from '../../../shared/application/ports';
import { DomainError } from '../../../shared/domain/errors';
import { type Coordinate, haversineM, insideLagos } from '../../../shared/domain/geo';
import { applyFleetTraffic, cellCenter, cellOf, congestionLevel, isUsableSample, isWorthSwitching } from '../domain/fleet-traffic';
import type { NavRoute } from '../domain/nav-route';
import type { DirectionsProvider, TrafficStore } from './ports';

export interface DirectionsResult {
  routes: NavRoute[];
  /** Fastest route after fleet traffic is applied. */
  recommendedId: string;
  provider: string;
  liveTraffic: boolean;
}

export interface RerouteResult {
  switch: boolean;
  current: NavRoute | null;
  better: NavRoute | null;
  savingS: number;
}

/** Street-level speed in Lagos when nothing else is known (km/h), used to colour live cells. */
const EXPECTED_URBAN_KMH = 30;

/**
 * In-app navigation for riders: road directions with alternatives, re-scored with
 * speeds our own riders recently achieved (fleet traffic), plus periodic reroute checks.
 */
export class NavigationUseCases {
  constructor(
    private readonly directions: DirectionsProvider,
    private readonly traffic: TrafficStore,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  get providerName(): string {
    return this.directions.name;
  }

  private async scored(from: Coordinate, to: Coordinate, heading: number | null): Promise<NavRoute[]> {
    if (!insideLagos(from) || !insideLagos(to)) throw new DomainError('Navigation works inside the Lagos service area only', 'OUT_OF_AREA');
    let routes: NavRoute[];
    try {
      routes = await this.directions.routes(from, to, heading);
    } catch (err) {
      this.logger.error('navigation: directions provider failed', { provider: this.directions.name, err });
      throw new DomainError('Directions are unavailable right now, try again shortly', 'DIRECTIONS_UNAVAILABLE', 503);
    }
    if (!routes.length) throw new DomainError('No drivable route found to that stop', 'NO_ROUTE', 404);
    const now = this.clock.now();
    const cells = [...new Set(routes.flatMap((r) => r.geometry.map(cellOf)))];
    const traffic = await this.traffic.get(cells, now);
    return routes.map((r) => applyFleetTraffic(r, traffic, now)).sort((a, b) => a.durationS - b.durationS);
  }

  async directionsFor(riderId: string, from: Coordinate, to: Coordinate, heading: number | null): Promise<DirectionsResult> {
    const routes = await this.scored(from, to, heading);
    const best = routes[0];
    this.logger.info('navigation: route planned', {
      riderId, provider: this.directions.name, options: routes.length, bestMin: Math.round(best.durationS / 60),
      km: Math.round(best.distanceM / 100) / 10, fleetCells: best.fleetCoverage, via: best.summary,
    });
    return { routes, recommendedId: best.id, provider: this.directions.name, liveTraffic: this.directions.name === 'mapbox' };
  }

  /**
   * Called every ~30 s while navigating: re-plans from the rider's position and
   * offers a switch when another road is now clearly faster (traffic, closures...).
   */
  async checkReroute(riderId: string, from: Coordinate, to: Coordinate, heading: number | null, currentSummary: string, currentRemainingS: number): Promise<RerouteResult> {
    const routes = await this.scored(from, to, heading);
    const current = routes.find((r) => r.summary === currentSummary) ?? null;
    const remaining = current?.durationS ?? currentRemainingS;
    const best = routes[0];
    const better = best !== current && isWorthSwitching(remaining, best.durationS) ? best : null;
    if (better) {
      this.logger.info('navigation: faster route found', { riderId, savingMin: Math.round((remaining - better.durationS) / 60), from: currentSummary, to: better.summary });
    }
    return { switch: !!better, current, better, savingS: better ? Math.round(remaining - better.durationS) : 0 };
  }

  /** Telemetry hook: every moving rider improves the fleet traffic picture. */
  async observe(riderId: string, prev: { location: Coordinate; updatedAt: number } | null, next: { location: Coordinate; speedKmh: number; updatedAt: number }) {
    let speed = next.speedKmh;
    if ((!speed || speed <= 0) && prev) {
      const dt = (next.updatedAt - prev.updatedAt) / 1000;
      if (dt > 0 && dt < 60) speed = (haversineM(prev.location, next.location) / dt) * 3.6;
    }
    if (!isUsableSample(speed) || !insideLagos(next.location)) return;
    await this.traffic.record(cellOf(next.location), speed, next.updatedAt).catch((err) =>
      this.logger.warn('navigation: failed to record traffic sample', { riderId, err }),
    );
    this.logger.trace('navigation: traffic sample', { riderId, cell: cellOf(next.location), speedKmh: Math.round(speed) });
  }

  /** Live congestion overlay for maps: slow cells only. */
  async trafficOverlay() {
    const cells = await this.traffic.liveCells(this.clock.now(), 2000);
    return cells
      .map((c) => ({ ...cellCenter(c.cell), speedKmh: Math.round(c.speedKmh), samples: c.samples, level: congestionLevel(c.speedKmh, EXPECTED_URBAN_KMH) }))
      .filter((c) => c.level !== 'free');
  }
}
