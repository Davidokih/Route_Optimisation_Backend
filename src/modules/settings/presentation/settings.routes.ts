import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { ConfigService } from '../application/config.service';
import {
  FIRST_SOLUTION_STRATEGIES,
  type FirstSolutionStrategy,
  STRATEGIES,
  type Strategy,
  type SystemConfig,
} from '../domain/system-config';

const strategyEnum = z.enum(STRATEGIES as [Strategy, ...Strategy[]]);

const configPatchSchema = z
  .object({
    strategy: strategyEnum,
    penaltyRatio: z.number().min(1).max(1000),
    expressMultiplier: z.number().min(1).max(10),
    batchSize: z.number().int().min(1).max(50),
    batchTimerS: z.number().int().min(3).max(600),
    delayThreshold: z.number().min(0.05).max(2),
    solverTimeoutMs: z.number().int().min(500).max(60_000),
    solverTimeLimitMs: z.number().int().min(100).max(30_000),
    firstSolutionStrategy: z.enum(FIRST_SOLUTION_STRATEGIES as [FirstSolutionStrategy, ...FirstSolutionStrategy[]]),
    cbFailureThreshold: z.number().int().min(1).max(20),
    cbOpenMs: z.number().int().min(1000).max(600_000),
    staticWaveS: z.number().int().min(30).max(3600),
    expressSlaMin: z.number().int().min(5).max(600),
    standardSlaMin: z.number().int().min(5).max(1440),
    serviceTimeS: z.number().int().min(0).max(1800),
    congestionMultiplier: z.number().min(0.5).max(4),
    versionOnTelemetry: z.boolean(),
    triageEnabled: z.boolean(),
  })
  .partial();

export function settingsRoutes(config: ConfigService, guards: Guards): Router {
  const r = Router();
  r.get('/admin/config', ...guards.admin, (_req, res) => res.json(config.get()));
  r.patch('/admin/config', ...guards.admin, asyncHandler(async (req, res) => {
    res.json(await config.update(req.user!, parse(configPatchSchema, req.body) as Partial<SystemConfig>));
  }));
  r.post('/admin/config/reset', ...guards.admin, asyncHandler(async (req, res) => res.json(await config.reset(req.user!))));

  /** Baseline comparison toggle (FR6): dispatchers may switch the routing strategy. */
  r.put('/strategy', ...guards.staff, asyncHandler(async (req, res) => {
    const { strategy } = parse(z.object({ strategy: strategyEnum }), req.body);
    res.json(await config.update(req.user!, { strategy }));
  }));
  return r;
}
