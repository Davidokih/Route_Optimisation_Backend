import type { Logger } from '../../../shared/application/ports';
import { DomainError } from '../../../shared/domain/errors';
import { silentLogger } from '../../../shared/infrastructure/logger';

/**
 * Serialises structural fleet mutations inside the single Node.js orchestrator so
 * read-modify-write sequences never interleave across `await` points. Long solver
 * calls run *outside* the queue; their results are guarded by the Redis version check.
 *
 * Every job is logged: added (with queue depth), removed from the queue / started
 * (with wait time), and completed or failed (with run time).
 */
export class MutationQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private depth = 0;
  private seq = 0;

  constructor(private readonly logger: Logger = silentLogger) {}

  get size(): number {
    return this.depth;
  }

  run<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const job = ++this.seq;
    const enqueuedAt = performance.now();
    this.depth++;
    this.logger.info('queue: job added', { job, label, depth: this.depth });

    const exec = async (): Promise<T> => {
      const startedAt = performance.now();
      this.logger.info('queue: job removed from queue, running', { job, label, waitMs: Math.round(startedAt - enqueuedAt), remaining: this.depth - 1 });
      try {
        const result = await fn();
        this.logger.info('queue: job completed', { job, label, runMs: Math.round(performance.now() - startedAt) });
        return result;
      } catch (err) {
        const runMs = Math.round(performance.now() - startedAt);
        if (err instanceof DomainError) {
          // expected business rejection (not found, conflict...): no stack trace needed
          this.logger.warn('queue: job rejected', { job, label, runMs, code: err.code, reason: err.message });
        } else {
          this.logger.error('queue: job failed', { job, label, runMs, err });
        }
        throw err;
      } finally {
        this.depth--;
      }
    };

    const result = this.tail.then(exec, exec);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
