import type { LoopLagSample } from '../application/metrics.service';

/**
 * Event-loop lag statistics from timer-tick samples.
 *
 * Each sample `d` is the extra delay (ms) of one `resolution`-ms timer tick. A naive
 * percentile over samples under-counts long stalls: a 1,200 ms freeze is ONE sample
 * among thousands, yet every WebSocket packet arriving during it waits up to 1.2 s.
 *
 * `p99` is therefore *time-weighted*: the 99th percentile of the delay an event
 * arriving at a uniformly random instant would experience. During a stall of length
 * d an arrival at offset t waits (d - t), so the share of wall-clock time with an
 * experienced delay above x is  Σ max(0, d_i - x) / Σ (d_i + resolution).
 */
export function experiencedLagPercentile(samples: number[], resolutionMs: number, p: number): number {
  const h = new LagHistogram(resolutionMs);
  for (const s of samples) h.record(s);
  return h.summary().p99;
}

/** Bucket upper bounds (ms): fine resolution where NFR1 matters, coarse for long stalls. */
const BOUNDS: number[] = (() => {
  const b: number[] = [];
  for (let v = 0.25; v <= 20; v += 0.25) b.push(v);
  for (let v = 25; v <= 200; v += 5) b.push(v);
  for (let v = 250; v <= 60_000; v += 50) b.push(v);
  b.push(Infinity);
  return b;
})();

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Constant-memory, O(buckets) lag histogram. Each bucket keeps its count and sum,
 * so the time-weighted P99 is computed from bucket means (error < bucket width).
 */
export class LagHistogram {
  private counts = new Float64Array(BOUNDS.length);
  private sums = new Float64Array(BOUNDS.length);
  private n = 0;
  private total = 0;
  private maxV = 0;

  constructor(private readonly resolutionMs: number) {}

  record(d: number): void {
    let lo = 0;
    let hi = BOUNDS.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d <= BOUNDS[mid]) hi = mid;
      else lo = mid + 1;
    }
    this.counts[lo] += 1;
    this.sums[lo] += d;
    this.n += 1;
    this.total += d;
    if (d > this.maxV) this.maxV = d;
  }

  reset(): void {
    this.counts.fill(0);
    this.sums.fill(0);
    this.n = this.total = this.maxV = 0;
  }

  summary(): LoopLagSample {
    if (this.n === 0) return { p50: 0, p99: 0, max: 0, mean: 0 };
    // sample-based median
    let acc = 0;
    let p50 = 0;
    for (let i = 0; i < BOUNDS.length; i++) {
      acc += this.counts[i];
      if (acc >= this.n / 2) {
        p50 = this.sums[i] / this.counts[i];
        break;
      }
    }
    // time-weighted P99 via bisection on the excess function
    const wallTime = this.total + this.n * this.resolutionMs;
    const target = 0.01 * wallTime;
    const excess = (x: number) => {
      let s = 0;
      for (let i = 0; i < BOUNDS.length; i++) {
        if (this.counts[i] === 0) continue;
        const mean = this.sums[i] / this.counts[i];
        if (mean > x) s += this.counts[i] * (mean - x);
      }
      return s;
    };
    let p99 = 0;
    if (excess(0) > target) {
      let lo = 0;
      let hi = this.maxV;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (excess(mid) > target) lo = mid;
        else hi = mid;
      }
      p99 = hi;
    }
    return { p50: r2(p50), p99: r2(p99), max: r2(this.maxV), mean: r2(this.total / this.n) };
  }
}

export function summarizeLag(samples: number[], resolutionMs: number): LoopLagSample {
  const h = new LagHistogram(resolutionMs);
  for (const s of samples) h.record(s);
  return h.summary();
}
