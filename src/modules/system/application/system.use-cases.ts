import type { AuthenticatedUser, EventPublisher, HealthProbe, Logger } from '../../../shared/application/ports';
import type { AuditService } from '../../audit';
import type { FleetBroadcaster, FleetStateRepository, MutationQueue } from '../../fleet';
import type { MetricsService } from '../../monitoring';
import type { CircuitBreaker, ResilienceUseCases, RollingHorizonController } from '../../optimization';
import type { ConfigService } from '../../settings';

export interface SystemDeps {
  fleet: FleetStateRepository;
  queue: MutationQueue;
  broadcaster: FleetBroadcaster;
  metrics: MetricsService;
  breaker: CircuitBreaker;
  controller: RollingHorizonController;
  resilience: ResilienceUseCases;
  config: ConfigService;
  audit: AuditService;
  publisher: EventPublisher;
  database: HealthProbe;
  logger: Logger;
  startedAt: number;
}

async function timed<T>(fn: () => Promise<T>) {
  const t0 = performance.now();
  try {
    const data = await fn();
    return { ok: true, ms: Math.round(performance.now() - t0), data };
  } catch (err) {
    return { ok: false, ms: Math.round(performance.now() - t0), error: (err as Error).message };
  }
}

/** Platform-wide overview and operations (admin overview page + dashboard metrics). */
export class SystemUseCases {
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(private readonly d: SystemDeps) {}

  /** Live metrics pushed to dashboards (NFR1/NFR2 instrumentation + breaker state). */
  async liveMetrics() {
    const { d } = this;
    return {
      ...d.metrics.snapshot(),
      circuit: d.breaker.snapshot(),
      stateVersion: await d.fleet.getVersion(),
      strategy: d.config.get().strategy,
      solverBusy: d.controller.isRunning,
    };
  }

  /** Samples event-loop lag every `intervalMs` and pushes metrics to dashboards. */
  startHeartbeat(intervalMs = 2000): void {
    this.heartbeat = setInterval(async () => {
      this.d.metrics.tick();
      try {
        this.d.publisher.toDashboards({ type: 'metrics', payload: await this.liveMetrics() });
      } catch (err) {
        this.d.logger.error('metrics push failed', { err: String(err) });
      }
    }, intervalMs);
  }

  stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
  }

  async status() {
    const { d } = this;
    const [redis, mongo, routeCalculator, snap] = await Promise.all([
      timed(() => d.fleet.ping()),
      timed(() => d.database.ping()),
      timed(() => d.resilience.solverHealth()),
      d.fleet.snapshot().catch(() => null),
    ]);
    const mem = process.memoryUsage();
    return {
      services: {
        backend: { ok: true, uptimeS: Math.round((Date.now() - d.startedAt) / 1000), node: process.version },
        redis,
        mongo,
        routeCalculator,
      },
      circuit: d.breaker.snapshot(),
      stateVersion: snap?.version ?? null,
      fleet: snap
        ? {
            ridersOnline: snap.riders.filter((r) => r.status !== 'OFFLINE').length,
            ridersTotal: snap.riders.length,
            openOrders: snap.orders.length,
            pendingOrders: snap.orders.filter((o) => o.status === 'PENDING').length,
            vktKm: Math.round(snap.riders.reduce((s, r) => s + (r.position?.odometerM ?? 0), 0) / 100) / 10,
          }
        : null,
      connections: d.publisher.connectionCounts(),
      memoryMb: { rss: Math.round(mem.rss / 1e6), heapUsed: Math.round(mem.heapUsed / 1e6) },
      metrics: d.metrics.snapshot(),
      config: d.config.get(),
    };
  }

  async resetMetrics(actor: AuthenticatedUser): Promise<void> {
    this.d.metrics.reset();
    await this.d.audit.record(actor, 'metrics.reset');
  }

  /** Clears every open order and route (riders stay online) - used between experiments. */
  async resetFleet(actor: AuthenticatedUser): Promise<void> {
    const { d } = this;
    await d.queue.run('admin:reset-fleet', async () => {
      const snap = await d.fleet.snapshot();
      await d.fleet.clearOrders();
      await d.fleet.resetOdometers();
      await d.fleet.mutate({
        riders: snap.riders.map(({ position: _p, ...r }) => ({
          ...r,
          route: [],
          lockedStopId: null,
          plannedFinishMs: null,
          plannedDurationS: null,
          status: r.status === 'OFFLINE' ? ('OFFLINE' as const) : ('IDLE' as const),
        })),
      });
      for (const r of snap.riders) d.broadcaster.pushRoute(r.id, [], null);
    });
    d.metrics.reset();
    await d.audit.record(actor, 'fleet.reset');
    d.broadcaster.schedule();
  }
}
