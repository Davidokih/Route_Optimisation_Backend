import { type Coordinate, haversineM } from '../../../shared/domain/geo';

/** GPS jumps larger than this are treated as re-positioning, not distance travelled. */
export const MAX_ODOMETER_STEP_M = 3000;

/**
 * Vehicle-kilometres-travelled (VKT) accumulation from consecutive GPS fixes.
 * Business rule: implausible jumps are ignored so VKT benchmarks stay honest.
 */
export function advanceOdometer(prev: { location: Coordinate; odometerM: number } | null, next: Coordinate): number {
  if (!prev) return 0;
  const step = haversineM(prev.location, next);
  return prev.odometerM + (step < MAX_ODOMETER_STEP_M ? step : 0);
}
