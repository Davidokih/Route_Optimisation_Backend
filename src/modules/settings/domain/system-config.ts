export type Strategy = 'DYNAMIC' | 'GREEDY' | 'STATIC' | 'MONOLITHIC';
export const STRATEGIES: Strategy[] = ['DYNAMIC', 'GREEDY', 'STATIC', 'MONOLITHIC'];

export type FirstSolutionStrategy = 'PATH_CHEAPEST_ARC' | 'PARALLEL_CHEAPEST_INSERTION' | 'LOCAL_CHEAPEST_INSERTION';
export const FIRST_SOLUTION_STRATEGIES: FirstSolutionStrategy[] = ['PATH_CHEAPEST_ARC', 'PARALLEL_CHEAPEST_INSERTION', 'LOCAL_CHEAPEST_INSERTION'];

/** Tunable runtime parameters of the dispatch platform. */
export interface SystemConfig {
  strategy: Strategy;
  penaltyRatio: number;
  expressMultiplier: number;
  batchSize: number;
  batchTimerS: number;
  delayThreshold: number;
  solverTimeoutMs: number;
  solverTimeLimitMs: number;
  /** OR-Tools construction heuristic before Guided Local Search (thesis: PATH_CHEAPEST_ARC). */
  firstSolutionStrategy: FirstSolutionStrategy;
  cbFailureThreshold: number;
  cbOpenMs: number;
  staticWaveS: number;
  expressSlaMin: number;
  standardSlaMin: number;
  serviceTimeS: number;
  congestionMultiplier: number;
  versionOnTelemetry: boolean;
  triageEnabled: boolean;
}

/** Defaults are the thresholds stated in thesis chapter 3. */
export const DEFAULT_CONFIG: SystemConfig = {
  strategy: 'DYNAMIC',
  penaltyRatio: 10,
  expressMultiplier: 2,
  batchSize: 3,
  batchTimerS: 15,
  delayThreshold: 0.2,
  solverTimeoutMs: 2000,
  solverTimeLimitMs: 1200,
  firstSolutionStrategy: 'PATH_CHEAPEST_ARC',
  cbFailureThreshold: 3,
  cbOpenMs: 30_000,
  staticWaveS: 300,
  expressSlaMin: 45,
  standardSlaMin: 90,
  serviceTimeS: 300,
  congestionMultiplier: 1,
  versionOnTelemetry: false,
  triageEnabled: true,
};

/** Business rule: the OR-Tools search budget must fit inside the HTTP timeout. */
export function validateConfig(cfg: SystemConfig): string | null {
  if (cfg.solverTimeLimitMs >= cfg.solverTimeoutMs) return 'solverTimeLimitMs must be below solverTimeoutMs';
  return null;
}
