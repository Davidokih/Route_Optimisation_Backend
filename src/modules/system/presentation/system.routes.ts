import { Router } from 'express';

import { asyncHandler, type Guards } from '../../../shared/http/middleware';
import type { SocketServer } from '../../../shared/realtime/socket-server';
import type { SystemUseCases } from '../application/system.use-cases';

export function systemRoutes(system: SystemUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/metrics', ...guards.staff, asyncHandler(async (_req, res) => res.json(await system.liveMetrics())));
  r.get('/admin/system', ...guards.admin, asyncHandler(async (_req, res) => res.json(await system.status())));
  r.post('/admin/metrics/reset', ...guards.admin, asyncHandler(async (req, res) => {
    await system.resetMetrics(req.user!);
    res.status(204).end();
  }));
  r.post('/admin/fleet/reset', ...guards.admin, asyncHandler(async (req, res) => {
    await system.resetFleet(req.user!);
    res.status(204).end();
  }));
  return r;
}

/** Dashboards get the current metrics immediately on connect. */
export function registerSystemSocket(sockets: SocketServer, system: SystemUseCases): void {
  sockets.onDashboardConnection(async (socket) => {
    socket.emit('metrics', await system.liveMetrics());
  });
}
