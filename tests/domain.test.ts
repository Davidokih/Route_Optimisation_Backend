import { describe, expect, it } from 'vitest';

import { toRouteStop } from '../src/modules/fleet/domain';
import type { Order, RiderView } from '../src/modules/fleet/domain';
import { CircuitBreaker } from '../src/modules/optimization/domain/circuit-breaker';
import { greedyPlan } from '../src/modules/optimization/domain/greedy-dispatcher';
import { applyPlan } from '../src/modules/optimization/domain/plan-applier';
import { buildRoutingProblem } from '../src/modules/optimization/domain/snapshot-builder';
import { triageInsertion } from '../src/modules/orders/domain/insertion-triage';
import { DEFAULT_CONFIG } from '../src/modules/settings/domain/system-config';
import { TravelEstimator } from '../src/shared/domain/geo';

const YABA = { lat: 6.5095, lng: 3.3711 };
const IKEJA = { lat: 6.6018, lng: 3.3515 };
const VI = { lat: 6.4281, lng: 3.4219 };
const LEKKI = { lat: 6.4474, lng: 3.472 };
const NOW = 1_700_000_000_000;
const est = new TravelEstimator();

const order = (id: string, pickup = IKEJA, dropoff = YABA, extra: Partial<Order> = {}): Order => ({
  id, pickup, dropoff, weightKg: 2, priority: 'STANDARD', status: 'PENDING', riderId: null,
  createdAt: NOW, slaDeadline: NOW + 90 * 60_000, optimized: false, ...extra,
});

const rider = (id: string, at = YABA, extra: Partial<RiderView> = {}): RiderView => ({
  id, name: id, capacityKg: 20, status: 'IDLE', lockedStopId: null, route: [], plannedFinishMs: null,
  plannedDurationS: null, position: { location: at, speedKmh: 0, heading: 0, updatedAt: NOW, odometerM: 0 }, ...extra,
});

describe('CircuitBreaker', () => {
  it('opens after N consecutive failures, half-opens after the cool-down, closes on success', () => {
    let t = 0;
    const cb = new CircuitBreaker(3, 30_000, () => t);
    cb.recordFailure('a');
    cb.recordFailure('b');
    expect(cb.snapshot().state).toBe('CLOSED');
    cb.recordFailure('c');
    expect(cb.snapshot().state).toBe('OPEN');
    expect(cb.allowRequest()).toBe(false);
    t = 30_000;
    expect(cb.allowRequest()).toBe(true); // single HALF_OPEN trial
    expect(cb.allowRequest()).toBe(false);
    cb.recordSuccess();
    expect(cb.snapshot()).toMatchObject({ state: 'CLOSED', consecutiveFailures: 0, totalTrips: 1 });
  });

  it('a failed half-open trial re-opens immediately', () => {
    let t = 0;
    const cb = new CircuitBreaker(3, 1000, () => t);
    cb.forceOpen();
    t = 1000;
    expect(cb.allowRequest()).toBe(true);
    cb.recordFailure('still down');
    expect(cb.snapshot().state).toBe('OPEN');
  });
});

describe('Rolling-horizon snapshot', () => {
  it('anchors a rider with a locked leg at that stop and forces the parcel dropoff to it', () => {
    const o = order('o1', IKEJA, LEKKI, { status: 'ASSIGNED', riderId: 'r1' });
    const locked = toRouteStop(o, 'o1:P');
    const r1 = rider('r1', YABA, { status: 'EN_ROUTE', lockedStopId: 'o1:P', route: [locked, toRouteStop(o, 'o1:D')] });
    const free = order('o2', VI, LEKKI);
    const p = buildRoutingProblem([r1, rider('r2', VI)], [o, free], DEFAULT_CONFIG, est, NOW, 'REPLACE');

    const pr1 = p.riders.find((r) => r.riderId === 'r1')!;
    expect(pr1.origin).toEqual(IKEJA);
    expect(pr1.loadKg).toBe(2);
    expect(pr1.availableInS).toBeGreaterThan(0);
    expect(p.stops.map((s) => s.stopId).sort()).toEqual(['o1:D', 'o2:D', 'o2:P']);
    expect(p.stops.find((s) => s.stopId === 'o1:D')!.forcedRiderId).toBe('r1');
  });

  it('applyPlan keeps the locked leg first and marks pickups as assigned', () => {
    const o = order('o1', IKEJA, LEKKI, { status: 'ASSIGNED', riderId: 'r1' });
    const free = order('o2', VI, LEKKI);
    const r1 = rider('r1', YABA, { status: 'EN_ROUTE', lockedStopId: 'o1:P', route: [toRouteStop(o, 'o1:P'), toRouteStop(o, 'o1:D')] });
    const plan = {
      routes: [
        { riderId: 'r1', stops: [{ stopId: 'o1:D' }] },
        { riderId: 'r2', stops: [{ stopId: 'o2:P' }, { stopId: 'o2:D' }] },
      ],
      unassigned: [],
    };
    const changes = applyPlan([r1, rider('r2', VI)], [o, free], plan, 'REPLACE', new Set(['o1', 'o2']), est, 300, NOW);
    const newR1 = changes.riders.find((r) => r.id === 'r1')!;
    expect(newR1.route.map((s) => s.stopId)).toEqual(['o1:P', 'o1:D']);
    expect(newR1.lockedStopId).toBe('o1:P');
    const o2 = changes.orders.find((x) => x.id === 'o2')!;
    expect(o2).toMatchObject({ status: 'ASSIGNED', riderId: 'r2', optimized: true });
    expect(changes.riders.find((r) => r.id === 'r2')!.lockedStopId).toBe('o2:P');
  });
});

describe('Greedy fallback', () => {
  it('assigns every order to the nearest rider with capacity, pickup before dropoff', () => {
    const orders = [order('a', VI, LEKKI), order('b', IKEJA, YABA)];
    const p = buildRoutingProblem([rider('r-vi', VI), rider('r-ikeja', IKEJA)], orders, DEFAULT_CONFIG, est, NOW, 'REPLACE');
    const plan = greedyPlan(p, new Map(), est);
    const routeOf = (id: string) => plan.routes.find((r) => r.riderId === id)!.stops.map((s) => s.stopId);
    expect(routeOf('r-vi')).toEqual(['a:P', 'a:D']);
    expect(routeOf('r-ikeja')).toEqual(['b:P', 'b:D']);
    expect(plan.unassigned).toEqual([]);
  });

  it('leaves an order unassigned when no rider has capacity', () => {
    const p = buildRoutingProblem([rider('r1')], [order('heavy', IKEJA, YABA, { weightKg: 25 })], DEFAULT_CONFIG, est, NOW, 'REPLACE');
    expect(greedyPlan(p, new Map(), est).unassigned).toEqual(['heavy:P', 'heavy:D']);
  });
});

describe('Insertion triage', () => {
  it('inserts after the locked leg without making existing deliveries late', () => {
    const existing = order('e', YABA, IKEJA, { status: 'ASSIGNED', riderId: 'r1' });
    const r1 = rider('r1', YABA, {
      status: 'EN_ROUTE', lockedStopId: 'e:P', route: [toRouteStop(existing, 'e:P'), toRouteStop(existing, 'e:D')],
    });
    const fresh = order('n', YABA, IKEJA);
    const hit = triageInsertion(fresh, [r1], [existing], est, 300, NOW)!;
    expect(hit).not.toBeNull();
    expect(hit.route[0].stopId).toBe('e:P');
    const ids = hit.route.map((s) => s.stopId);
    expect(ids.indexOf('n:P')).toBeLessThan(ids.indexOf('n:D'));
  });

  it('rejects an insertion that would breach the new order SLA', () => {
    const r1 = rider('r1', LEKKI);
    const impossible = order('x', IKEJA, LEKKI, { slaDeadline: NOW + 60_000 });
    expect(triageInsertion(impossible, [r1], [], est, 300, NOW)).toBeNull();
  });
});

describe('Triage stays inside its time budget', () => {
  it('never exceeds the configured budget even with long routes and many riders', () => {
    const many = Array.from({ length: 50 }, (_, i) => {
      const route = Array.from({ length: 10 }, (_, k) => toRouteStop(order(`x${i}-${k}`, IKEJA, YABA), `x${i}-${k}:${k % 2 ? 'D' : 'P'}`));
      return rider(`r${i}`, YABA, { status: 'EN_ROUTE', route });
    });
    const t0 = performance.now();
    triageInsertion(order('n', YABA, IKEJA), many, [], est, 300, NOW);
    expect(performance.now() - t0).toBeLessThan(25);
  });
});
