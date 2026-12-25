import type { RoutePlan, RoutingProblem } from '../domain/routing';
import type { SolverRun } from '../domain/solver-run';

export interface SolveRequest {
  jobId: string;
  stateVersion: number;
  problem: RoutingProblem;
  timeoutMs: number;
}

export interface SolveResponse {
  jobId: string;
  stateVersion: number;
  plan: RoutePlan;
}

/** Any engine able to plan routes (remote OR-Tools Route_calculator or in-process baseline). */
export interface RouteSolverGateway {
  readonly engine: 'ORTOOLS' | 'IN_PROCESS';
  solve(req: SolveRequest): Promise<SolveResponse>;
}

export class SolverTimeoutError extends Error {}

export interface ChaosSettings {
  delay_ms: number;
  fail_rate: number;
}

/** Operational endpoints of the Route_calculator (health + chaos controls). */
export interface SolverAdminGateway {
  health(): Promise<Record<string, unknown>>;
  getChaos(): Promise<ChaosSettings>;
  setChaos(cfg: ChaosSettings): Promise<ChaosSettings>;
}

export interface SolverRunRepository {
  record(run: SolverRun): Promise<void>;
  list(limit: number, outcome?: string): Promise<SolverRun[]>;
  summary(): Promise<Record<string, number>>;
}
