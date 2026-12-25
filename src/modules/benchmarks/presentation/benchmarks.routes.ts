import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { BenchmarkUseCases } from '../application/benchmark.use-cases';

const captureSchema = z.object({
  notes: z.string().max(500).optional(),
  riderCount: z.number().int().min(0).optional(),
  orderCount: z.number().int().min(0).optional(),
});

export function benchmarksRoutes(benchmarks: BenchmarkUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/admin/benchmarks', ...guards.admin, asyncHandler(async (_req, res) => res.json(await benchmarks.list())));
  r.post('/admin/benchmarks', ...guards.admin, asyncHandler(async (req, res) => {
    res.status(201).json(await benchmarks.capture(req.user!, parse(captureSchema, req.body)));
  }));
  r.delete('/admin/benchmarks/:runId', ...guards.admin, asyncHandler(async (req, res) => {
    await benchmarks.delete(req.user!, req.params.runId);
    res.status(204).end();
  }));
  return r;
}
