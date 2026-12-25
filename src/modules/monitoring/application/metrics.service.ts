export interface LoopLagSample {
  p50: number;
  p99: number;
  max: number;
  mean: number;
}

/** Port for the event-loop delay histogram (perf_hooks in infrastructure). */
export interface LoopLagMonitor {
  /** Lag over the window since the previous call (window is then reset). */
  sampleWindow(): LoopLagSample;
  /** Lag since the last `resetCumulative()` (used for benchmark P99). */
  cumulative(): LoopLagSample;
  resetCumulative(): void;
}

export interface Counters {
  cycles: number;
  committed: number;
  stale: number;
  rebased: number;
  fallbacks: number;
  solverErrors: number;
  skipped: number;
  triageHits: number;
  triageMisses: number;
  delayTriggers: number;
  ordersCreated: number;
  ordersCompleted: number;
  ordersOnTime: number;
  ordersCancelled: number;
}

const zeroCounters = (): Counters => ({
  cycles: 0, committed: 0, stale: 0, rebased: 0, fallbacks: 0, solverErrors: 0, skipped: 0, triageHits: 0,
  triageMisses: 0, delayTriggers: 0, ordersCreated: 0, ordersCompleted: 0, ordersOnTime: 0, ordersCancelled: 0,
});

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** Collects the quantitative evidence for NFR1-NFR3 (thesis table 3.2). */
export class MetricsService {
  counters: Counters = zeroCounters();
  private cycleLatencies: number[] = [];
  private loopHistory: Array<LoopLagSample & { t: number }> = [];
  private lastCycle: Record<string, unknown> | null = null;
  private resetAt = Date.now();

  constructor(private readonly loop: LoopLagMonitor) {}

  inc(key: keyof Counters, by = 1): void {
    this.counters[key] += by;
  }

  recordCycle(latencyMs: number, summary: Record<string, unknown>): void {
    this.cycleLatencies.push(latencyMs);
    if (this.cycleLatencies.length > 500) this.cycleLatencies.shift();
    this.lastCycle = { ...summary, latencyMs, at: Date.now() };
  }

  /** Called every tick by the composition root; returns the window sample. */
  tick(): LoopLagSample & { t: number } {
    const s = { ...this.loop.sampleWindow(), t: Date.now() };
    this.loopHistory.push(s);
    if (this.loopHistory.length > 150) this.loopHistory.shift();
    return s;
  }

  reset(): void {
    this.counters = zeroCounters();
    this.cycleLatencies = [];
    this.loopHistory = [];
    this.lastCycle = null;
    this.loop.resetCumulative();
    this.resetAt = Date.now();
  }

  snapshot() {
    const c = this.counters;
    return {
      since: this.resetAt,
      counters: { ...c },
      loop: {
        current: this.loopHistory[this.loopHistory.length - 1] ?? null,
        cumulative: this.loop.cumulative(),
        history: this.loopHistory,
      },
      cycle: {
        p50: Math.round(percentile(this.cycleLatencies, 50)),
        p95: Math.round(percentile(this.cycleLatencies, 95)),
        max: Math.round(Math.max(0, ...this.cycleLatencies)),
        count: this.cycleLatencies.length,
        last: this.lastCycle,
      },
      slaPct: c.ordersCompleted ? Math.round((c.ordersOnTime / c.ordersCompleted) * 1000) / 10 : null,
    };
  }
}
