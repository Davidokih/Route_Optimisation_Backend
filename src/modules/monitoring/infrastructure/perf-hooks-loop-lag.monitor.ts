import { performance } from 'node:perf_hooks';

import type { LoopLagMonitor, LoopLagSample } from '../application/metrics.service';
import { LagHistogram } from '../domain/lag-statistics';

export const RESOLUTION_MS = 10;

/**
 * NFR1 instrumentation. A 10 ms timer measures, with perf_hooks' monotonic clock,
 * how late each tick fires; the lateness is time the single-threaded event loop
 * was blocked. Both histograms are constant-memory, so reading metrics never
 * becomes a source of lag itself.
 *
 * Note: on Windows the OS timer granularity (~15.6 ms) adds ~5 ms of baseline
 * even on an idle process; run thesis benchmarks on Linux / Docker.
 */
export class PerfHooksLoopLagMonitor implements LoopLagMonitor {
  private readonly window = new LagHistogram(RESOLUTION_MS);
  private readonly total = new LagHistogram(RESOLUTION_MS);
  private expected = performance.now() + RESOLUTION_MS;

  constructor() {
    const tick = () => {
      const now = performance.now();
      const delay = Math.max(0, now - this.expected);
      this.window.record(delay);
      this.total.record(delay);
      this.expected = now + RESOLUTION_MS;
      setTimeout(tick, RESOLUTION_MS).unref();
    };
    setTimeout(tick, RESOLUTION_MS).unref();
  }

  sampleWindow(): LoopLagSample {
    const s = this.window.summary();
    this.window.reset();
    return s;
  }

  cumulative(): LoopLagSample {
    return this.total.summary();
  }

  resetCumulative(): void {
    this.total.reset();
  }
}
