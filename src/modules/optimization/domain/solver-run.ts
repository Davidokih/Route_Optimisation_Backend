import type { Strategy } from '../../settings/domain/system-config';

export type CycleOutcome = 'COMMITTED' | 'STALE' | 'FALLBACK' | 'SKIPPED' | 'ERROR';
export type Engine = 'ORTOOLS' | 'GREEDY' | 'IN_PROCESS';

/** One rolling-horizon optimization cycle, persisted for evaluation (Chapter 4). */
export interface SolverRun {
  jobId: string;
  strategy: Strategy;
  trigger: string;
  stateVersion: number;
  outcome: CycleOutcome;
  engine: Engine;
  fallbackReason?: string;
  latencyMs: number;
  solveMs?: number;
  matrixSource?: string;
  riders: number;
  stops: number;
  unassigned: number;
  distanceM?: number;
  lateS?: number;
  createdAt: Date;
}
