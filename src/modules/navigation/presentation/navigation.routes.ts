import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import { coordinateSchema } from '../../../shared/http/validation';
import type { NavigationUseCases } from '../application/navigation.use-cases';

const directionsSchema = z.object({
  from: coordinateSchema,
  to: coordinateSchema,
  heading: z.number().min(0).max(360).nullish(),
});

const rerouteSchema = directionsSchema.extend({
  currentSummary: z.string().max(200),
  currentRemainingS: z.number().min(0).max(24 * 3600),
});

export function navigationRoutes(nav: NavigationUseCases, guards: Guards): Router {
  const r = Router();
  r.post('/navigation/directions', ...guards.rider, asyncHandler(async (req, res) => {
    const b = parse(directionsSchema, req.body);
    res.json(await nav.directionsFor(req.user!.riderId!, b.from, b.to, b.heading ?? null));
  }));
  r.post('/navigation/reroute-check', ...guards.rider, asyncHandler(async (req, res) => {
    const b = parse(rerouteSchema, req.body);
    res.json(await nav.checkReroute(req.user!.riderId!, b.from, b.to, b.heading ?? null, b.currentSummary, b.currentRemainingS));
  }));
  // riders and dispatchers both see fleet congestion on their maps
  r.get('/navigation/traffic', ...guards.authenticated, asyncHandler(async (_req, res) => res.json(await nav.trafficOverlay())));
  return r;
}
