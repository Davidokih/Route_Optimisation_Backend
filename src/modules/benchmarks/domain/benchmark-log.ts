/** One experiment result row (thesis table 3.4, Benchmark_Log). */
export interface BenchmarkLog {
  runId: string;
  strategyType: string;
  riderCount: number;
  orderCount: number;
  totalVktKm: number;
  /** null when no delivery completed inside the window (not 0 %). */
  slaPct: number | null;
  p99LoopLagMs: number;
  p95CycleMs: number;
  staleRejects: number;
  fallbacks: number;
  durationS: number;
  notes?: string;
  createdAt: Date;
}

export interface BenchmarkInputs {
  runId: string;
  strategy: string;
  activeRiders: number;
  ordersCreated: number;
  odometerMetres: number[];
  slaPct: number | null;
  cumulativeP99LagMs: number;
  cycleP95Ms: number;
  staleRejects: number;
  fallbacks: number;
  windowStartedAt: number;
  now: number;
  overrides?: { riderCount?: number; orderCount?: number; notes?: string };
}

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;

/** Business rule: how a live metrics window becomes a benchmark record. */
export function buildBenchmarkLog(i: BenchmarkInputs): BenchmarkLog {
  return {
    runId: i.runId,
    strategyType: i.strategy,
    riderCount: i.overrides?.riderCount ?? i.activeRiders,
    orderCount: i.overrides?.orderCount ?? i.ordersCreated,
    totalVktKm: round(i.odometerMetres.reduce((s, m) => s + m, 0) / 1000, 1),
    slaPct: i.slaPct,
    p99LoopLagMs: round(i.cumulativeP99LagMs, 2),
    p95CycleMs: i.cycleP95Ms,
    staleRejects: i.staleRejects,
    fallbacks: i.fallbacks,
    durationS: Math.round((i.now - i.windowStartedAt) / 1000),
    notes: i.overrides?.notes,
    createdAt: new Date(i.now),
  };
}
