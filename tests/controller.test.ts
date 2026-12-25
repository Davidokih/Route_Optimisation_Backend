import { describe, expect, it } from 'vitest';

import { silentLogger } from '../src/shared/infrastructure/logger';

import type { AuditService } from '../src/modules/audit';
import { FleetBroadcaster, type CommitResult, type FleetMutation, type FleetSnapshot, type FleetStateRepository, MutationQueue } from '../src/modules/fleet';
import type { Order, RiderView } from '../src/modules/fleet/domain';
import { MetricsService } from '../src/modules/monitoring';
import { CircuitBreaker, RollingHorizonController, type RouteSolverGateway, type SolverRun, SolverTimeoutError } from '../src/modules/optimization';
import type { SolveRequest, SolveResponse } from '../src/modules/optimization/application/ports';
import { greedyPlan } from '../src/modules/optimization/domain/greedy-dispatcher';
import { ConfigService } from '../src/modules/settings';
import type { EventPublisher } from '../src/shared/application/ports';
import { TravelEstimator } from '../src/shared/domain/geo';

const NOW = Date.now();

/** In-memory FleetStateRepository with the same versioning semantics as the Redis Lua script. */
class MemoryFleet implements FleetStateRepository {
  version = 0;
  riders = new Map<string, RiderView>();
  orders = new Map<string, Order>();
  async snapshot(): Promise<FleetSnapshot> {
    return { version: this.version, riders: [...this.riders.values()].map((r) => structuredClone(r)), orders: [...this.orders.values()].map((o) => structuredClone(o)) };
  }
  async getVersion() { return this.version; }
  async getRider(id: string) { return this.riders.get(id) ?? null; }
  async getOrder(id: string) { return this.orders.get(id) ?? null; }
  async mutate(m: FleetMutation, expected?: number): Promise<CommitResult> {
    if (expected !== undefined && expected !== this.version) return { committed: false, version: this.version };
    for (const r of m.riders ?? []) this.riders.set(r.id, { ...r, position: this.riders.get(r.id)?.position ?? null });
    for (const o of m.orders ?? []) {
      if (['COMPLETED', 'CANCELLED'].includes(o.status)) this.orders.delete(o.id);
      else this.orders.set(o.id, o);
    }
    this.version += 1;
    return { committed: true, version: this.version };
  }
  async updatePosition() {}
  async getPosition() { return null; }
  async saveMeta() {}
  async clearOrders() {}
  async resetOdometers() {}
  async ping() { return 0; }
}

const publisher: EventPublisher = { toDashboards() {}, toRider() {}, connectionCounts: () => ({ riders: 0, dashboards: 0 }) };
const loop = { sampleWindow: () => ({ p50: 0, p99: 0, max: 0, mean: 0 }), cumulative: () => ({ p50: 0, p99: 0, max: 0, mean: 0 }), resetCumulative() {} };
const est = new TravelEstimator();

function setup(solver: RouteSolverGateway) {
  const fleet = new MemoryFleet();
  fleet.riders.set('r1', {
    id: 'r1', name: 'r1', capacityKg: 20, status: 'IDLE', lockedStopId: null, route: [], plannedFinishMs: null, plannedDurationS: null,
    position: { location: { lat: 6.5095, lng: 3.3711 }, speedKmh: 0, heading: 0, updatedAt: NOW, odometerM: 0 },
  });
  fleet.orders.set('o1', {
    id: 'o1', pickup: { lat: 6.6018, lng: 3.3515 }, dropoff: { lat: 6.5, lng: 3.35 }, weightKg: 2, priority: 'EXPRESS',
    status: 'PENDING', riderId: null, createdAt: NOW, slaDeadline: NOW + 45 * 60_000, optimized: false,
  });
  const runs: SolverRun[] = [];
  const config = new ConfigService({ load: async () => null, save: async () => {} }, { record: async () => {} } as unknown as AuditService);
  const breaker = new CircuitBreaker(3, 30_000);
  const controller = new RollingHorizonController({
    fleet, remoteSolver: solver, inProcessSolver: solver, runs: { record: async (r) => void runs.push(r), list: async () => [], summary: async () => ({}) },
    publisher, broadcaster: new FleetBroadcaster(fleet, publisher, silentLogger), config, metrics: new MetricsService(loop),
    breaker, queue: new MutationQueue(), clock: { now: () => Date.now() }, logger: silentLogger, estimator: est,
  });
  return { fleet, runs, breaker, controller };
}

/** Fake Route_calculator that answers with the greedy plan, optionally mutating state mid-solve. */
const fakeSolver = (onSolve?: () => void | Promise<void>): RouteSolverGateway => ({
  engine: 'ORTOOLS',
  async solve(req: SolveRequest): Promise<SolveResponse> {
    await onSolve?.();
    return { jobId: req.jobId, stateVersion: req.stateVersion, plan: greedyPlan(req.problem, new Map(), est) };
  },
});

describe('RollingHorizonController', () => {
  it('commits a solver plan when the state version is unchanged', async () => {
    const { fleet, runs, controller } = setup(fakeSolver());
    await controller.runCycle('test');
    expect(runs[0].outcome).toBe('COMMITTED');
    expect(fleet.orders.get('o1')).toMatchObject({ status: 'ASSIGNED', riderId: 'r1' });
    expect(fleet.riders.get('r1')!.lockedStopId).toBe('o1:P');
  });

  it('discards a stale plan when a dependency of the plan changed during the solve (FR4)', async () => {
    let fleetRef: MemoryFleet;
    const solver = fakeSolver(async () => {
      // order cancelled mid-solve -> real conflict
      await fleetRef.mutate({ orders: [{ ...fleetRef.orders.get('o1')!, status: 'CANCELLED' }] });
    });
    const { fleet, runs, controller } = setup(solver);
    fleetRef = fleet;
    controller.stop();
    await controller.runCycle('test');
    expect(runs[0].outcome).toBe('STALE');
    expect(runs[0].fallbackReason).toMatch(/conflict: order o1 closed/);
    expect(fleet.riders.get('r1')!.route).toEqual([]);
  });

  it('rebases a stale plan when only additive changes happened (new order mid-solve)', async () => {
    let fleetRef: MemoryFleet;
    const solver = fakeSolver(async () => {
      const o1 = fleetRef.orders.get('o1')!;
      await fleetRef.mutate({ orders: [{ ...o1, id: 'o2', optimized: false }] });
    });
    const { fleet, runs, controller } = setup(solver);
    fleetRef = fleet;
    controller.stop();
    await controller.runCycle('test');
    expect(runs[0].outcome).toBe('COMMITTED');
    expect(runs[0].fallbackReason).toMatch(/^rebased/);
    expect(fleet.orders.get('o1')).toMatchObject({ status: 'ASSIGNED', riderId: 'r1' });
    expect(fleet.orders.get('o2')).toMatchObject({ status: 'PENDING', riderId: null }); // waits for next batch
  });

  it('falls back to greedy on solver timeout and trips the breaker after 3 failures (FR5)', async () => {
    const failing: RouteSolverGateway = { engine: 'ORTOOLS', solve: async () => { throw new SolverTimeoutError('slow'); } };
    const { fleet, runs, breaker, controller } = setup(failing);
    for (let i = 0; i < 3; i++) await controller.runCycle(`t${i}`);
    expect(runs.map((r) => r.outcome)).toEqual(['FALLBACK', 'FALLBACK', 'FALLBACK']);
    expect(runs[0].fallbackReason).toMatch(/^timeout/);
    expect(breaker.snapshot().state).toBe('OPEN');
    expect(fleet.orders.get('o1')!.status).toBe('ASSIGNED'); // dispatch never stalled
    await controller.runCycle('t3');
    expect(runs[3].fallbackReason).toBe('circuit-open');
  });
});
