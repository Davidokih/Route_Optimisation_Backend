import { randomBytes } from 'node:crypto';

import type { Clock, Logger } from '../../../shared/application/ports';
import { ConflictError, DomainError, NotFoundError } from '../../../shared/domain/errors';
import { type Coordinate, insideLagos, type TravelEstimator } from '../../../shared/domain/geo';
import {
  finalizeRider,
  type FleetBroadcaster,
  type FleetStateRepository,
  isOpen,
  type MutationQueue,
  type Order,
  type OrderCreator,
  type Priority,
} from '../../fleet';
import type { MetricsService } from '../../monitoring';
import type { RollingHorizonController } from '../../optimization';
import type { ConfigService } from '../../settings';
import { triageInsertion } from '../domain/insertion-triage';
import type { OrderHistoryRepository } from './ports';

export interface CreateOrderInput {
  pickup: Coordinate;
  dropoff: Coordinate;
  pickupAddress?: string;
  dropoffAddress?: string;
  customerName?: string;
  weightKg: number;
  priority: Priority;
  slaMinutes?: number;
}

export interface OrderDeps {
  fleet: FleetStateRepository;
  history: OrderHistoryRepository;
  config: ConfigService;
  metrics: MetricsService;
  queue: MutationQueue;
  controller: RollingHorizonController;
  broadcaster: FleetBroadcaster;
  estimator: TravelEstimator;
  clock: Clock;
  logger: Logger;
}

const newOrderId = () => `ORD-${randomBytes(3).toString('hex').toUpperCase()}`;

export class OrderUseCases {
  constructor(private readonly d: OrderDeps) {}

  /** FR2 + FR3 step 2: persist the order and attempt sub-5ms local insertion triage. */
  /** `creator` is the authenticated dispatcher (or admin) placing the order. */
  async create(input: CreateOrderInput, creator?: OrderCreator): Promise<{ order: Order; triage: { riderId: string; ms: number } | null }> {
    const { d } = this;
    if (!insideLagos(input.pickup) || !insideLagos(input.dropoff)) {
      d.logger.warn('order: rejected, outside Lagos service area', { pickup: input.pickup, dropoff: input.dropoff, by: creator?.staffCode ?? creator?.name });
      throw new DomainError('Pickup and dropoff must be inside the Lagos service area', 'OUT_OF_AREA');
    }
    const cfg = d.config.get();
    const now = d.clock.now();
    const slaMin = input.slaMinutes ?? (input.priority === 'EXPRESS' ? cfg.expressSlaMin : cfg.standardSlaMin);
    const order: Order = {
      id: newOrderId(),
      pickup: input.pickup,
      dropoff: input.dropoff,
      pickupAddress: input.pickupAddress,
      dropoffAddress: input.dropoffAddress,
      customerName: input.customerName,
      weightKg: input.weightKg,
      priority: input.priority,
      status: 'PENDING',
      riderId: null,
      createdAt: now,
      slaDeadline: now + slaMin * 60_000,
      optimized: false,
      createdBy: creator,
    };
    d.logger.info('order: received', {
      orderId: order.id, priority: order.priority, weightKg: order.weightKg, slaMin,
      from: order.pickupAddress, to: order.dropoffAddress, by: creator?.staffCode ?? creator?.name ?? 'system',
    });

    // Triage fills the gap *between* global cycles; while a solve is in flight the
    // order simply joins the next batch (avoids conflicting with the pending plan).
    const triageAllowed =
      cfg.triageEnabled && (cfg.strategy === 'DYNAMIC' || cfg.strategy === 'MONOLITHIC') && !d.controller.isRunning;
    const result = await d.queue.run(`order:create ${order.id}`, async () => {
      if (!triageAllowed) {
        d.logger.debug('order: triage skipped, waiting for next batch', { orderId: order.id, reason: d.controller.isRunning ? 'solver busy' : `strategy=${cfg.strategy}` });
        await d.fleet.mutate({ orders: [order] });
        return { order, triage: null };
      }
      const snap = await d.fleet.snapshot();
      const t0 = performance.now();
      const estimator = d.estimator.withCongestion(cfg.congestionMultiplier);
      const hit = triageInsertion(order, snap.riders, snap.orders, estimator, cfg.serviceTimeS, now);
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      if (!hit) {
        d.metrics.inc('triageMisses');
        d.logger.info('order: no rider can take it now, queued for next optimization batch', { orderId: order.id, triageMs: ms });
        await d.fleet.mutate({ orders: [order] });
        return { order, triage: null };
      }
      d.metrics.inc('triageHits');
      d.logger.info('order: assigned by insertion triage', { orderId: order.id, riderId: hit.riderId, addedS: Math.round(hit.addedSeconds), triageMs: ms });
      const rider = snap.riders.find((r) => r.id === hit.riderId)!;
      const assigned: Order = { ...order, status: 'ASSIGNED', riderId: hit.riderId };
      const riderState = finalizeRider(rider, hit.route, estimator, cfg.serviceTimeS, now);
      await d.fleet.mutate({ orders: [assigned], riders: [riderState] });
      d.broadcaster.pushRoute(riderState.id, riderState.route, riderState.lockedStopId);
      return { order: assigned, triage: { riderId: hit.riderId, ms } };
    });

    d.metrics.inc('ordersCreated');
    d.broadcaster.schedule();
    d.controller.onOrderCreated();
    return result;
  }

  async cancel(orderId: string): Promise<Order> {
    const { d } = this;
    const cfg = d.config.get();
    const cancelled = await d.queue.run(`order:cancel ${orderId}`, async () => {
      const order = await d.fleet.getOrder(orderId);
      if (!order || !isOpen(order)) {
        d.logger.warn('order: cancel failed, not an open order', { orderId });
        throw new NotFoundError('Open order');
      }
      if (order.status === 'IN_TRANSIT') {
        d.logger.warn('order: cancel refused, parcel already picked up', { orderId, riderId: order.riderId });
        throw new ConflictError('Parcel already picked up; cannot cancel');
      }
      const updated: Order = { ...order, status: 'CANCELLED', completedAt: d.clock.now() };
      const riders = [];
      if (order.riderId) {
        const rider = await d.fleet.getRider(order.riderId);
        if (rider) {
          const route = rider.route.filter((s) => s.orderId !== orderId);
          const lockedGone = rider.lockedStopId?.startsWith(`${orderId}:`);
          riders.push(
            finalizeRider({ ...rider, lockedStopId: lockedGone ? null : rider.lockedStopId }, route,
              d.estimator.withCongestion(cfg.congestionMultiplier), cfg.serviceTimeS, d.clock.now()),
          );
        }
      }
      await d.fleet.mutate({ orders: [updated], riders });
      for (const r of riders) d.broadcaster.pushRoute(r.id, r.route, r.lockedStopId);
      return updated;
    });
    d.metrics.inc('ordersCancelled');
    d.logger.info('order: cancelled', { orderId, riderId: cancelled.riderId });
    await d.history.archive(cancelled).catch((err) => {
      d.logger.error('order: failed to archive cancelled order to MongoDB', { orderId, err });
      throw err;
    });
    d.controller.onStructuralChange();
    d.broadcaster.schedule();
    return cancelled;
  }

  async listOpen(): Promise<Order[]> {
    return (await this.d.fleet.snapshot()).orders.sort((a, b) => b.createdAt - a.createdAt);
  }

  async listHistory(status: string | undefined, limit: number): Promise<Order[]> {
    return this.d.history.list({ status, limit });
  }

  stats() {
    return this.d.history.stats();
  }

  /** Completed dropoffs are archived by the tracking module through this use case. */
  archive(order: Order): Promise<void> {
    return this.d.history.archive(order);
  }
}
