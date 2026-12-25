import { Router } from 'express';

import { asyncHandler, type Guards } from '../../../shared/http/middleware';
import type { FleetStateRepository } from '../application/ports';

export function fleetRoutes(fleet: FleetStateRepository, guards: Guards): Router {
  const r = Router();
  r.get('/fleet', ...guards.staff, asyncHandler(async (_req, res) => res.json(await fleet.snapshot())));
  return r;
}
