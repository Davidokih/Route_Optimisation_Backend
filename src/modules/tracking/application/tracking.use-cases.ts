import type { Clock, EventPublisher, Logger } from '../../../shared/application/ports';
import { DomainError, ForbiddenError, NotFoundError } from '../../../shared/domain/errors';
import type { Coordinate, TravelEstimator } from '../../../shared/domain/geo';
import {
  finalizeRider,
  type FleetBroadcaster,
  type FleetStateRepository,
  isDelayed,
  type MutationQueue,
  type Order,
  type RiderPosition,
  type RiderState,
} from '../../fleet';
import type { MetricsService } from '../../monitoring';
import type { RollingHorizonController } from '../../optimization';
import type { OrderHistoryRepository } from '../../orders';
import type { RiderPresence, RiderProfileRepository } from '../../riders';
import type { ConfigService } from '../../settings';
import { advanceOdometer } from '../domain/odometer';

export interface TelemetryInput {
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
}

/** Notified of every GPS ping (e.g. navigation learns fleet traffic from it). */
export interface TelemetryObserver {
  observe(riderId: string, prev: RiderPosition | null, next: RiderPosition): Promise<void>;
}

export interface TrackingDeps {
  fleet: FleetStateRepository;
  profiles: RiderProfileRepository;
  history: OrderHistoryRepository;
  config: ConfigService;
  metrics: MetricsService;
  queue: MutationQueue;
  controller: RollingHorizonController;
  broadcaster: FleetBroadcaster;
  publisher: EventPublisher;
  estimator: TravelEstimator;
  clock: Clock;
  logger: Logger;
  telemetryObservers?: TelemetryObserver[];
}

export class TrackingUseCases implements RiderPresence {
  constructor(private readonly d: TrackingDeps) {}

  private est() {
    return this.d.estimator.withCongestion(this.d.config.get().congestionMultiplier);
  }

  /** Rider socket connected: register the rider in the live fleet. */
  async goOnline(riderId: string, at?: Coordinate): Promise<RiderState> {
    const { d } = this;
    const profile = await d.profiles.get(riderId);
    if (!profile || !profile.active) {
      d.logger.warn('rider: connection refused (not registered or deactivated)', { riderId });
      throw new ForbiddenError('Rider is not registered or is deactivated');
    }
    if (at) {
      const prev = await d.fleet.getPosition(riderId);
      await d.fleet.updatePosition(
        riderId,
        { location: at, speedKmh: 0, heading: 0, updatedAt: d.clock.now(), odometerM: prev?.odometerM ?? 0 },
        false,
      );
    }
    const state = await d.queue.run(`rider:online ${riderId}`, async () => {
      const existing = await d.fleet.getRider(riderId);
      const base: RiderState = existing
        ? { ...existing, name: profile.name, capacityKg: profile.capacityKg }
        : {
            id: riderId, name: profile.name, capacityKg: profile.capacityKg, status: 'IDLE',
            lockedStopId: null, route: [], plannedFinishMs: null, plannedDurationS: null,
          };
      const { position: _p, ...clean } = base as RiderState & { position?: unknown };
      const next: RiderState = { ...clean, status: clean.route.length ? 'EN_ROUTE' : 'IDLE' };
      await d.fleet.mutate({ riders: [next] });
      return next;
    });
    d.logger.info('rider: online', { riderId, status: state.status, stops: state.route.length, at });
    d.controller.onStructuralChange();
    d.broadcaster.schedule();
    return state;
  }

  /** Rider disconnected: unstarted pickups go back to the pool; carried parcels stay. */
  async goOffline(riderId: string): Promise<void> {
    const { d } = this;
    const cfg = d.config.get();
    const released = await d.queue.run(`rider:offline ${riderId}`, async () => {
      const rider = await d.fleet.getRider(riderId);
      if (!rider) return 0;
      const snap = await d.fleet.snapshot();
      const carried = new Set(snap.orders.filter((o) => o.status === 'IN_TRANSIT' && o.riderId === riderId).map((o) => o.id));
      const keep = rider.route.filter((s) => carried.has(s.orderId));
      const releasedOrders: Order[] = snap.orders
        .filter((o) => o.riderId === riderId && !carried.has(o.id) && (o.status === 'ASSIGNED' || o.status === 'PENDING'))
        .map((o) => ({ ...o, riderId: null, status: 'PENDING' as const }));
      const lockedKept = keep.some((s) => s.stopId === rider.lockedStopId);
      const state = finalizeRider(
        { ...rider, status: 'OFFLINE', lockedStopId: lockedKept ? rider.lockedStopId : null },
        keep, this.est(), cfg.serviceTimeS, d.clock.now(),
      );
      await d.fleet.mutate({ riders: [state], orders: releasedOrders });
      return releasedOrders.length;
    });
    d.logger.info('rider: offline', { riderId, releasedOrders: released });
    if (released) d.controller.trigger(`rider-offline:${riderId}`);
    d.broadcaster.schedule();
  }

  /** FR1: ingest a 3-second GPS ping. Positions are stored apart from structural state. */
  async ingestTelemetry(riderId: string, t: TelemetryInput): Promise<void> {
    const { d } = this;
    const cfg = d.config.get();
    const now = d.clock.now();
    const prev = await d.fleet.getPosition(riderId);
    const location = { lat: t.lat, lng: t.lng };
    const odometerM = advanceOdometer(prev, location);
    const position: RiderPosition = { location, speedKmh: t.speedKmh, heading: t.heading, updatedAt: now, odometerM };
    await d.fleet.updatePosition(riderId, position, cfg.versionOnTelemetry);
    for (const o of d.telemetryObservers ?? []) {
      o.observe(riderId, prev, position).catch((err) => d.logger.warn('rider: telemetry observer failed', { riderId, err }));
    }
    d.logger.trace('rider: GPS ping', { riderId, lat: t.lat, lng: t.lng, speedKmh: t.speedKmh });
    d.publisher.toDashboards({ type: 'rider:position', payload: { riderId, ...position } });

    const rider = await d.fleet.getRider(riderId);
    if (
      rider &&
      isDelayed(location, rider.route, rider.plannedFinishMs, rider.plannedDurationS, this.est(), cfg.serviceTimeS, cfg.delayThreshold, now)
    ) {
      d.controller.onRiderDelayed(riderId);
    }
  }

  /** Rider reached a stop: pickup -> IN_TRANSIT, dropoff -> COMPLETED; lock the next leg. */
  async arriveAtStop(riderId: string, stopIdValue: string): Promise<RiderState> {
    const { d } = this;
    const cfg = d.config.get();
    const now = d.clock.now();
    const { state, completed } = await d.queue.run(`rider:arrive ${riderId} ${stopIdValue}`, async () => {
      const rider = await d.fleet.getRider(riderId);
      if (!rider) throw new NotFoundError('Rider');
      const stop = rider.route.find((s) => s.stopId === stopIdValue);
      if (!stop) {
        d.logger.warn('rider: arrival rejected, stop not on route', { riderId, stopId: stopIdValue });
        throw new DomainError(`Stop ${stopIdValue} is not on this rider's route`, 'NOT_ON_ROUTE');
      }
      const order = await d.fleet.getOrder(stop.orderId);
      if (!order) {
        d.logger.warn('rider: arrival rejected, order no longer open', { riderId, stopId: stopIdValue });
        throw new NotFoundError('Order');
      }

      let updated: Order;
      if (stop.type === 'PICKUP') {
        updated = { ...order, status: 'IN_TRANSIT', riderId, pickedUpAt: now };
      } else {
        if (order.status !== 'IN_TRANSIT') {
          d.logger.warn('rider: dropoff rejected, parcel not picked up yet', { riderId, orderId: order.id });
          throw new DomainError('Parcel has not been picked up yet', 'NOT_PICKED_UP');
        }
        const lateSeconds = Math.max(0, Math.round((now - order.slaDeadline) / 1000));
        updated = { ...order, status: 'COMPLETED', completedAt: now, lateSeconds };
      }
      const route = rider.route.filter((s) => s.stopId !== stopIdValue);
      const next = finalizeRider(
        { ...rider, lockedStopId: rider.lockedStopId === stopIdValue ? null : rider.lockedStopId },
        route, this.est(), cfg.serviceTimeS, now,
      );
      await d.fleet.mutate({ riders: [next], orders: [updated] });
      if (stop.type === 'PICKUP') d.logger.info('order: picked up', { orderId: order.id, riderId, nextStop: next.lockedStopId });
      return { state: next, completed: updated.status === 'COMPLETED' ? updated : null };
    });

    if (completed) {
      d.metrics.inc('ordersCompleted');
      if (!completed.lateSeconds) d.metrics.inc('ordersOnTime');
      const late = completed.lateSeconds ?? 0;
      (late ? d.logger.warn : d.logger.info).call(d.logger, late ? 'order: delivered LATE' : 'order: delivered on time', {
        orderId: completed.id, riderId, lateS: late, minutesTaken: Math.round((now - completed.createdAt) / 60_000),
      });
      d.history.archive(completed).catch((err) => d.logger.error('order: failed to archive delivered order to MongoDB', { orderId: completed.id, err }));
    }
    d.controller.onStructuralChange();
    d.broadcaster.pushRoute(riderId, state.route, state.lockedStopId);
    d.broadcaster.schedule();
    return state;
  }

  async currentRoute(riderId: string) {
    const r = await this.d.fleet.getRider(riderId);
    return { route: r?.route ?? [], lockedStopId: r?.lockedStopId ?? null };
  }
}
