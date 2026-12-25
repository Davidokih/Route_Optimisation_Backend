import { randomUUID } from 'node:crypto';

import type { AuthenticatedUser, Clock } from '../../../shared/application/ports';
import { NotFoundError } from '../../../shared/domain/errors';
import type { AuditService } from '../../audit';
import type { FleetStateRepository } from '../../fleet';
import type { MetricsService } from '../../monitoring';
import type { ConfigService } from '../../settings';
import { type BenchmarkLog, buildBenchmarkLog } from '../domain/benchmark-log';
import type { BenchmarkRepository } from './ports';

export class BenchmarkUseCases {
  constructor(
    private readonly repo: BenchmarkRepository,
    private readonly metrics: MetricsService,
    private readonly fleet: FleetStateRepository,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(): Promise<BenchmarkLog[]> {
    return this.repo.list();
  }

  /** Captures the live metrics window as a Benchmark_Log row. */
  async capture(actor: AuthenticatedUser, overrides: { notes?: string; riderCount?: number; orderCount?: number }) {
    const m = this.metrics.snapshot();
    const snap = await this.fleet.snapshot();
    const log = buildBenchmarkLog({
      runId: randomUUID(),
      strategy: this.config.get().strategy,
      activeRiders: snap.riders.filter((r) => r.status !== 'OFFLINE').length,
      ordersCreated: m.counters.ordersCreated,
      odometerMetres: snap.riders.map((r) => r.position?.odometerM ?? 0),
      slaPct: m.slaPct,
      cumulativeP99LagMs: m.loop.cumulative.p99,
      cycleP95Ms: m.cycle.p95,
      staleRejects: m.counters.stale,
      fallbacks: m.counters.fallbacks,
      windowStartedAt: m.since,
      now: this.clock.now(),
      overrides,
    });
    const saved = await this.repo.record(log);
    await this.audit.record(actor, 'benchmark.capture', log.runId, { strategy: log.strategyType });
    return saved;
  }

  async delete(actor: AuthenticatedUser, runId: string): Promise<void> {
    if (!(await this.repo.delete(runId))) throw new NotFoundError('Benchmark');
    await this.audit.record(actor, 'benchmark.delete', runId);
  }
}
