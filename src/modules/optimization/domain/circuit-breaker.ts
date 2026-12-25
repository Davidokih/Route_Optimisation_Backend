export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  lastFailureReason: string | null;
  totalTrips: number;
}

/**
 * Stateful circuit breaker (Nygard, 2018) guarding the Route_calculator.
 *
 * CLOSED   -> calls pass; N consecutive failures/timeouts trip it OPEN.
 * OPEN     -> calls short-circuit to the greedy fallback for `openMs`.
 * HALF_OPEN-> one trial call; success closes, failure re-opens.
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private lastFailureReason: string | null = null;
  private totalTrips = 0;
  private trialInFlight = false;

  constructor(
    private failureThreshold: number,
    private openMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  configure(failureThreshold: number, openMs: number): void {
    this.failureThreshold = failureThreshold;
    this.openMs = openMs;
  }

  /** Returns true when a call to the remote solver may be attempted. */
  allowRequest(): boolean {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN' && this.openedAt !== null && this.now() - this.openedAt >= this.openMs) {
      this.state = 'HALF_OPEN';
      this.trialInFlight = false;
    }
    if (this.state === 'HALF_OPEN' && !this.trialInFlight) {
      this.trialInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.trialInFlight = false;
  }

  recordFailure(reason: string): void {
    this.consecutiveFailures += 1;
    this.lastFailureReason = reason;
    this.trialInFlight = false;
    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.trip();
    }
  }

  forceOpen(reason = 'forced by admin'): void {
    this.lastFailureReason = reason;
    this.trip();
  }

  reset(): void {
    this.recordSuccess();
    this.lastFailureReason = null;
  }

  snapshot(): CircuitSnapshot {
    // Surface the OPEN -> HALF_OPEN transition even when nobody has called allowRequest().
    const state =
      this.state === 'OPEN' && this.openedAt !== null && this.now() - this.openedAt >= this.openMs
        ? 'HALF_OPEN'
        : this.state;
    return {
      state,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAt,
      lastFailureReason: this.lastFailureReason,
      totalTrips: this.totalTrips,
    };
  }

  private trip(): void {
    if (this.state !== 'OPEN') this.totalTrips += 1;
    this.state = 'OPEN';
    this.openedAt = this.now();
  }
}
