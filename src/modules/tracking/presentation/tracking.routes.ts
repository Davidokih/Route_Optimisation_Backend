import { Router } from 'express';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { TrackingUseCases } from '../application/tracking.use-cases';
import { stopArrivalSchema, telemetrySchema } from './rider.socket';

/** REST fallback for rider clients that cannot hold a WebSocket. */
export function trackingRoutes(tracking: TrackingUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/rider/route', ...guards.rider, asyncHandler(async (req, res) => res.json(await tracking.currentRoute(req.user!.riderId!))));
  r.post('/rider/telemetry', ...guards.rider, asyncHandler(async (req, res) => {
    await tracking.ingestTelemetry(req.user!.riderId!, parse(telemetrySchema, req.body));
    res.status(204).end();
  }));
  r.post('/rider/arrive', ...guards.rider, asyncHandler(async (req, res) => {
    const { stopId } = parse(stopArrivalSchema, req.body);
    res.json(await tracking.arriveAtStop(req.user!.riderId!, stopId));
  }));
  return r;
}
