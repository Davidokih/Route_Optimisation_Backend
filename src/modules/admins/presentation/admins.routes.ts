import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { AdminUseCases } from '../application/admin.use-cases';

const createSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().max(30).optional(),
  password: z.string().min(8).max(100),
  isSuperAdmin: z.boolean().optional(),
});

const updateSchema = z
  .object({
    name: z.string().min(2).max(100),
    phone: z.string().max(30),
    password: z.string().min(8).max(100),
    isSuperAdmin: z.boolean(),
    active: z.boolean(),
  })
  .partial();

export function adminsRoutes(admins: AdminUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/admin/admins', ...guards.admin, asyncHandler(async (_req, res) => res.json(await admins.list())));
  r.post('/admin/admins', ...guards.admin, asyncHandler(async (req, res) => {
    res.status(201).json(await admins.create(req.user!, parse(createSchema, req.body)));
  }));
  r.patch('/admin/admins/:id', ...guards.admin, asyncHandler(async (req, res) => {
    res.json(await admins.update(req.user!, req.params.id, parse(updateSchema, req.body)));
  }));
  r.delete('/admin/admins/:id', ...guards.admin, asyncHandler(async (req, res) => {
    await admins.delete(req.user!, req.params.id);
    res.status(204).end();
  }));
  return r;
}
