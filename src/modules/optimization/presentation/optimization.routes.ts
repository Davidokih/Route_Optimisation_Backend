import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import { listQuerySchema } from '../../../shared/http/validation';
import type { ResilienceUseCases } from '../application/resilience.use-cases';
import type { RollingHorizonController } from '../application/rolling-horizon-controller';

const chaosSchema = z.object({ delay_ms: z.number().int().min(0).max(120_000), fail_rate: z.number().min(0).max(1) });

export function optimizationRoutes(controller: RollingHorizonController, resilience: ResilienceUseCases, guards: Guards): Router {
  const r = Router();
  r.post('/optimize', ...guards.staff, (req, res) => {
    controller.trigger(`manual:${req.user!.email}`);
    res.status(202).json({ accepted: true });
  });

  r.post('/admin/circuit/:action(reset|trip)', ...guards.admin, asyncHandler(async (req, res) => {
    res.json(await resilience.circuitAction(req.user!, req.params.action as 'reset' | 'trip'));
  }));
  r.get('/admin/chaos', ...guards.admin, asyncHandler(async (_req, res) => res.json(await resilience.getChaos())));
  r.put('/admin/chaos', ...guards.admin, asyncHandler(async (req, res) => res.json(await resilience.setChaos(req.user!, parse(chaosSchema, req.body)))));
  r.get('/admin/solver-runs', ...guards.admin, asyncHandler(async (req, res) => {
    const q = parse(listQuerySchema, req.query);
    res.json(await resilience.solverRuns(q.limit, q.outcome));
  }));
  return r;
}
