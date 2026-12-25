import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import { coordinateSchema, listQuerySchema } from '../../../shared/http/validation';
import type { OrderUseCases } from '../application/order.use-cases';

const createOrderSchema = z.object({
  pickup: coordinateSchema,
  dropoff: coordinateSchema,
  pickupAddress: z.string().max(200).optional(),
  dropoffAddress: z.string().max(200).optional(),
  customerName: z.string().max(100).optional(),
  weightKg: z.number().min(0.1).max(50),
  priority: z.enum(['EXPRESS', 'STANDARD']),
  slaMinutes: z.number().int().min(5).max(24 * 60).optional(),
});

export function ordersRoutes(orders: OrderUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/orders', ...guards.staff, asyncHandler(async (_req, res) => res.json(await orders.listOpen())));
  r.get('/orders/history', ...guards.staff, asyncHandler(async (req, res) => {
    const q = parse(listQuerySchema, req.query);
    res.json(await orders.listHistory(q.status, q.limit));
  }));
  r.post('/orders', ...guards.staff, asyncHandler(async (req, res) => {
    const u = req.user!;
    const creator = { id: u.sub, name: u.name, role: u.role as 'ADMIN' | 'DISPATCHER', staffCode: u.staffCode ?? null };
    res.status(202).json(await orders.create(parse(createOrderSchema, req.body), creator));
  }));
  r.post('/orders/:id/cancel', ...guards.staff, asyncHandler(async (req, res) => res.json(await orders.cancel(req.params.id))));
  r.get('/admin/order-stats', ...guards.admin, asyncHandler(async (_req, res) => res.json(await orders.stats())));
  return r;
}
