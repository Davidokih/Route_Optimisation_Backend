import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { DispatcherUseCases } from '../application/dispatcher.use-cases';
import { DISPATCH_ZONES, type DispatchZone, type Shift, SHIFTS } from '../domain/dispatcher';

const zones = z.array(z.enum(DISPATCH_ZONES as [DispatchZone, ...DispatchZone[]])).max(DISPATCH_ZONES.length);
const shift = z.enum(SHIFTS as [Shift, ...Shift[]]);

const createSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().max(30).optional(),
  password: z.string().min(8).max(100),
  zones: zones.default([]),
  shift: shift.default('MORNING'),
});

const updateSchema = z
  .object({ name: z.string().min(2).max(100), phone: z.string().max(30), password: z.string().min(8).max(100), zones, shift, active: z.boolean() })
  .partial();

export function dispatchersRoutes(dispatchers: DispatcherUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/admin/dispatchers', ...guards.admin, asyncHandler(async (_req, res) => res.json(await dispatchers.list())));
  r.post('/admin/dispatchers', ...guards.admin, asyncHandler(async (req, res) => {
    res.status(201).json(await dispatchers.create(req.user!, parse(createSchema, req.body)));
  }));
  r.patch('/admin/dispatchers/:id', ...guards.admin, asyncHandler(async (req, res) => {
    res.json(await dispatchers.update(req.user!, req.params.id, parse(updateSchema, req.body)));
  }));
  r.delete('/admin/dispatchers/:id', ...guards.admin, asyncHandler(async (req, res) => {
    await dispatchers.delete(req.user!, req.params.id);
    res.status(204).end();
  }));
  return r;
}
