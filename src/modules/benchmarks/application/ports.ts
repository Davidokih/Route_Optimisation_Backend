import type { BenchmarkLog } from '../domain/benchmark-log';

export interface BenchmarkRepository {
  record(log: BenchmarkLog): Promise<BenchmarkLog>;
  list(): Promise<BenchmarkLog[]>;
  delete(runId: string): Promise<boolean>;
}
