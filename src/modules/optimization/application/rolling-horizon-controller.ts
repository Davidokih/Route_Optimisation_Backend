import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import type { Clock, EventPublisher, Logger } from '../../../shared/application/ports';
import type { TravelEstimator } from '../../../shared/domain/geo';
import type { FleetBroadcaster, FleetSnapshot, FleetStateRepository, MutationQueue } from '../../fleet';
import type { MetricsService } from '../../monitoring';
import type { ConfigService, Strategy } from '../../settings';
import type { CircuitBreaker } from '../domain/circuit-breaker';
import { greedyPlan } from '../domain/greedy-dispatcher';
import { applyPlan } from '../domain/plan-applier';
import { canRebasePlan } from '../domain/plan-rebase';
import type { RoutePlan, RoutingProblem } from '../domain/routing';
import { buildRoutingProblem } from '../domain/snapshot-builder';
import type { CycleOutcome, SolverRun } from '../domain/solver-run';
import { type RouteSolverGateway, type SolverRunRepository, SolverTimeoutError } from './ports';

export interface ControllerDeps {
  fleet: FleetStateRepository;
  remoteSolver: RouteSolverGateway;
  inProcessSolver: RouteSolverGateway;
  runs: SolverRunRepository;
  publisher: EventPublisher;
  broadcaster: FleetBroadcaster;
  config: ConfigService;
  metrics: MetricsService;
  breaker: CircuitBreaker;
  queue: MutationQueue;
  clock: Clock;
  logger: Logger;
  estimator: TravelEstimator;
}

/** After this many consecutive stale rejections a greedy commit guarantees progress. */
const MAX_STALE_STREAK = 3;

/**
 * Hybrid rolling-horizon trigger controller (thesis 3.6.1, FR3-FR5).
 *
 * Triggers: batch of N unoptimized orders, rolling timer, or a >20% route delay.
 * Each cycle: snapshot (version V) -> circuit-breaker gate -> Route_calculator
 * (outside the mutation queue) -> commit only if Redis is still at version V.
 */
export class RollingHorizonController {
  private running = false;
  private rerunReason: string | null = null;
  private unoptimized = 0;
  private dirty = false;
  private lastCycleAt = 0;
  private lastWaveAt = 0;
  private staleStreak = 0;
  private lastDelayTrigger = new Map<string, number>();
  private ticker: NodeJS.Timeout | null = null;

  constructor(private readonly d: ControllerDeps) {}

  start(): void {
    this.d.logger.info('controller: started', { strategy: this.d.config.get().strategy });
    this.lastCycleAt = this.lastWaveAt = this.d.clock.now();
    this.ticker = setInterval(() => this.onTick(), 1000);
  }

  stop(): void {
    if (this.ticker) clearInterval(this.ticker);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /* --------------------------- trigger inputs --------------------------- */

  onOrderCreated(): void {
    const { strategy, batchSize } = this.d.config.get();
    this.unoptimized += 1;
    this.d.logger.debug('trigger: order counted towards batch', { unoptimized: this.unoptimized, batchSize, strategy });
    if (strategy === 'GREEDY') return this.trigger('order-greedy');
    if (strategy === 'STATIC') return;
    if (this.unoptimized >= batchSize) this.trigger(`batch=${this.unoptimized}`);
  }

  onStructuralChange(): void {
    this.dirty = true;
  }

  onRiderDelayed(riderId: string): void {
    const cfg = this.d.config.get();
    if (cfg.strategy !== 'DYNAMIC' && cfg.strategy !== 'MONOLITHIC') return;
    const now = this.d.clock.now();
    if (now - (this.lastDelayTrigger.get(riderId) ?? 0) < cfg.batchTimerS * 1000) return;
    this.lastDelayTrigger.set(riderId, now);
    this.d.metrics.inc('delayTriggers');
    this.d.logger.warn('trigger: rider running late (>delay threshold)', { riderId, threshold: cfg.delayThreshold });
    this.trigger(`delay:${riderId}`);
  }

  trigger(reason: string): void {
    if (this.running) {
      this.d.logger.debug('trigger: solver busy, cycle queued to run next', { reason, replaces: this.rerunReason });
      this.rerunReason = reason;
      return;
    }
    this.d.logger.info('trigger: starting optimization cycle', { reason });
    void this.runCycle(reason);
  }

  private onTick(): void {
    const cfg = this.d.config.get();
    const now = this.d.clock.now();
    if (cfg.strategy === 'STATIC') {
      if (now - this.lastWaveAt >= cfg.staticWaveS * 1000) {
        this.lastWaveAt = now;
        this.trigger('static-wave');
      }
      return;
    }
    if (cfg.strategy === 'GREEDY') return;
    if (now - this.lastCycleAt >= cfg.batchTimerS * 1000 && (this.dirty || this.unoptimized > 0)) {
      this.trigger(`timer=${cfg.batchTimerS}s`);
    }
  }

  /* ------------------------------ the cycle ----------------------------- */

  async runCycle(trigger: string): Promise<void> {
    const { d } = this;
    const cfg = d.config.get();
    const strategy: Strategy = cfg.strategy;
    const mode = strategy === 'STATIC' ? 'APPEND' : 'REPLACE';
    const estimator = d.estimator.withCongestion(cfg.congestionMultiplier);
    const jobId = randomUUID();
    const t0 = performance.now();

    this.running = true;
    this.lastCycleAt = d.clock.now();
    this.dirty = false;
    this.unoptimized = 0;
    d.metrics.inc('cycles');
    const log = d.logger.child({ job: jobId.slice(0, 8), trigger });
    log.info('cycle: started', { strategy, mode });

    let outcome: CycleOutcome = 'SKIPPED';
    let engine: SolverRun['engine'] = strategy === 'MONOLITHIC' ? 'IN_PROCESS' : 'ORTOOLS';
    let fallbackReason: string | undefined;
    let plan: RoutePlan | undefined;
    let version = 0;
    let problem: RoutingProblem | undefined;

    try {
      if (strategy === 'GREEDY' || this.staleStreak >= MAX_STALE_STREAK) {
        fallbackReason = strategy === 'GREEDY' ? undefined : `stale-streak=${this.staleStreak}`;
        log.info('cycle: using greedy dispatcher', { reason: fallbackReason ?? 'GREEDY strategy' });
        ({ plan, version, problem } = await this.commitGreedy(mode, estimator));
        engine = 'GREEDY';
        outcome = strategy === 'GREEDY' ? 'COMMITTED' : 'FALLBACK';
        if (strategy !== 'GREEDY') d.metrics.inc('fallbacks');
        this.staleStreak = 0;
        return;
      }

      // 1) consistent snapshot tagged with the current state_version
      const snap = await d.queue.run('cycle:snapshot', () => d.fleet.snapshot());
      version = snap.version;
      problem = buildRoutingProblem(snap.riders, snap.orders, cfg, estimator, d.clock.now(), mode);
      log.debug('cycle: snapshot taken', { stateVersion: version, riders: problem.riders.length, stops: problem.stops.length });
      if (problem.stops.length === 0 || problem.riders.length === 0) {
        d.metrics.inc('skipped');
        log.info('cycle: skipped (nothing to route)', { riders: problem.riders.length, stops: problem.stops.length });
        return;
      }

      // 2) circuit-breaker gate (remote solver only)
      const remote = strategy !== 'MONOLITHIC';
      const gateway = remote ? d.remoteSolver : d.inProcessSolver;
      if (remote && !d.breaker.allowRequest()) {
        fallbackReason = 'circuit-open';
        log.warn('cycle: circuit breaker OPEN, skipping Route_calculator', { breaker: d.breaker.snapshot() });
      } else {
        try {
          const before = d.breaker.snapshot().state;
          log.info('cycle: sending problem to solver', { engine: gateway.engine, stateVersion: version, riders: problem.riders.length, stops: problem.stops.length, timeoutMs: cfg.solverTimeoutMs });
          const sentAt = performance.now();
          const res = await gateway.solve({ jobId, stateVersion: version, problem, timeoutMs: cfg.solverTimeoutMs });
          if (remote) d.breaker.recordSuccess();
          if (remote && before !== 'CLOSED') log.info('circuit breaker: CLOSED again (solver recovered)', { was: before });
          if (res.stateVersion !== version || res.jobId !== jobId) throw new Error('solver echoed a foreign job');
          plan = res.plan;
          log.info('cycle: solver replied', {
            ms: Math.round(performance.now() - sentAt), solveMs: plan.solveMs, matrix: plan.matrixSource,
            distanceKm: plan.distanceM !== undefined ? Math.round(plan.distanceM / 100) / 10 : undefined, lateS: plan.lateS, unassigned: plan.unassigned.length,
          });
        } catch (err) {
          const reason = err instanceof SolverTimeoutError ? `timeout>${cfg.solverTimeoutMs}ms` : `error:${(err as Error).message}`;
          d.metrics.inc('solverErrors');
          const wasState = d.breaker.snapshot().state;
          if (remote) d.breaker.recordFailure(reason);
          fallbackReason = reason;
          this.log('warn', `Solver call failed (${reason}); dispatching via greedy fallback`, log, { err });
          const nowState = d.breaker.snapshot();
          if (remote && nowState.state === 'OPEN' && wasState !== 'OPEN') {
            log.error('circuit breaker: TRIPPED OPEN', { consecutiveFailures: nowState.consecutiveFailures, openForMs: cfg.cbOpenMs, reason });
          }
        }
      }

      if (!plan) {
        log.warn('cycle: falling back to greedy dispatch', { reason: fallbackReason });
        ({ plan, version, problem } = await this.commitGreedy(mode, estimator));
        engine = 'GREEDY';
        outcome = 'FALLBACK';
        d.metrics.inc('fallbacks');
        return;
      }

      // 3) optimistic version guard: commit only if nothing mutated meanwhile
      const solved = plan;
      const solvedProblem = problem;
      const orderIds = new Set(solvedProblem.stops.map((s) => s.orderId));
      const result = await d.queue.run('cycle:commit-plan', async () => {
        const first = await d.fleet.mutate(
          applyPlan(snap.riders, snap.orders, solved, mode, orderIds, estimator, cfg.serviceTimeS, d.clock.now()),
          version,
        );
        if (first.committed) return { committed: true, rebased: false, reason: '', storeVersion: first.version };
        log.info('cycle: state_version moved during solve, checking for conflicts', { planVersion: version, storeVersion: first.version });
        // 3b) version moved: rebase onto the fresh state if no dependency of the plan changed
        const fresh = await d.fleet.snapshot();
        const verdict = canRebasePlan(solvedProblem, snap, fresh);
        if (!verdict.ok) return { committed: false, rebased: false, reason: verdict.reason, storeVersion: fresh.version };
        const second = await d.fleet.mutate(
          applyPlan(fresh.riders, fresh.orders, solved, mode, orderIds, estimator, cfg.serviceTimeS, d.clock.now()),
          fresh.version,
        );
        return { committed: second.committed, rebased: true, reason: 'concurrent', storeVersion: second.version };
      });
      if (result.committed) {
        outcome = 'COMMITTED';
        this.staleStreak = 0;
        d.metrics.inc('committed');
        if (result.rebased) {
          d.metrics.inc('rebased');
          fallbackReason = `rebased v${version}->v${result.storeVersion - 1}`;
        }
        log.info('cycle: plan committed', { stateVersion: result.storeVersion, rebased: result.rebased });
      } else {
        outcome = 'STALE';
        fallbackReason = `conflict: ${result.reason}`;
        this.staleStreak += 1;
        d.metrics.inc('stale');
        this.rerunReason ??= 'stale-retry';
        this.log('warn', `Discarded stale plan v${version} (${result.reason}); re-triggering`, log, { staleStreak: this.staleStreak });
      }
    } catch (err) {
      outcome = 'ERROR';
      this.log('error', `Optimization cycle failed: ${(err as Error).message}`, log, { err });
    } finally {
      const latencyMs = Math.round(performance.now() - t0);
      this.running = false;
      if (outcome !== 'SKIPPED') {
        const level = outcome === 'ERROR' ? 'error' : outcome === 'COMMITTED' ? 'info' : 'warn';
        log[level]('cycle: finished', { outcome, engine, latencyMs, stateVersion: version, fallbackReason });
      }
      await this.finish({
        jobId, strategy, trigger, stateVersion: version, outcome, engine, fallbackReason, latencyMs,
        solveMs: plan?.solveMs, matrixSource: plan?.matrixSource,
        riders: problem?.riders.length ?? 0, stops: problem?.stops.length ?? 0,
        unassigned: plan?.unassigned.length ?? 0, distanceM: plan?.distanceM, lateS: plan?.lateS,
        createdAt: new Date(),
      });
      const again = this.rerunReason;
      this.rerunReason = null;
      if (again) {
        log.debug('cycle: running the queued trigger next', { reason: again });
        setImmediate(() => this.trigger(again));
      }
    }
  }

  /** Greedy plan computed and committed inside the mutation queue: it can never go stale. */
  private async commitGreedy(mode: 'REPLACE' | 'APPEND', estimator: TravelEstimator) {
    const { d } = this;
    const cfg = d.config.get();
    return d.queue.run('cycle:greedy-commit', async () => {
      const snap: FleetSnapshot = await d.fleet.snapshot();
      const problem = buildRoutingProblem(snap.riders, snap.orders, cfg, estimator, d.clock.now(), mode);
      const current = new Map(
        snap.riders.map((r) => [r.id, mode === 'APPEND' ? [] : r.route.filter((s) => s.stopId !== r.lockedStopId).map((s) => s.stopId)]),
      );
      const plan = greedyPlan(problem, current, estimator);
      const orderIds = new Set(problem.stops.map((s) => s.orderId));
      const changes = applyPlan(snap.riders, snap.orders, plan, mode, orderIds, estimator, cfg.serviceTimeS, d.clock.now());
      const res = await d.fleet.mutate(changes);
      return { plan, version: res.version, problem };
    });
  }

  private async finish(run: SolverRun): Promise<void> {
    const { d } = this;
    if (run.outcome !== 'SKIPPED') {
      d.metrics.recordCycle(run.latencyMs, { outcome: run.outcome, engine: run.engine, trigger: run.trigger });
      d.runs.record(run).catch((err) => d.logger.error('failed to save solver run to MongoDB', { job: run.jobId, err }));
      d.publisher.toDashboards({ type: 'cycle:completed', payload: run });
    }
    await d.fleet
      .saveMeta({
        circuit_state: d.breaker.snapshot().state,
        consecutive_failures: d.breaker.snapshot().consecutiveFailures,
        active_job_id: run.jobId,
      })
      .catch((err) => d.logger.warn('failed to save sync metadata to Redis', { err }));
    if (run.outcome === 'COMMITTED' || run.outcome === 'FALLBACK') {
      const snap = await d.fleet.snapshot();
      for (const r of snap.riders) d.broadcaster.pushRoute(r.id, r.route, r.lockedStopId);
      d.broadcaster.schedule();
    }
  }

  /** Logs to the terminal and mirrors the message to the dashboards' activity feed. */
  private log(level: 'info' | 'warn' | 'error', message: string, logger: Logger = this.d.logger, meta?: Record<string, unknown>): void {
    logger[level](message, meta);
    this.d.publisher.toDashboards({ type: 'log', payload: { level, message, at: this.d.clock.now() } });
  }
}
