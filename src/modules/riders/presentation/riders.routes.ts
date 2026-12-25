import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { RiderRegistryUseCases } from '../application/rider-registry.use-cases';
import { VEHICLE_TYPES, type VehicleType } from '../domain/rider-profile';

const vehicleSchema = z.enum(VEHICLE_TYPES as [VehicleType, ...VehicleType[]]);

const createRiderSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  phone: z.string().max(30).optional(),
  vehicleType: vehicleSchema.default('MOTORCYCLE'),
  capacityKg: z.number().min(1).max(2000).optional(),
});

const updateRiderSchema = z
  .object({
    name: z.string().min(2).max(100),
    phone: z.string().max(30),
    password: z.string().min(8).max(100),
    vehicleType: vehicleSchema,
    capacityKg: z.number().min(1).max(2000),
    active: z.boolean(),
  })
  .partial();

export function ridersRoutes(registry: RiderRegistryUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/admin/riders', ...guards.admin, asyncHandler(async (_req, res) => res.json(await registry.list())));
  r.post('/admin/riders', ...guards.admin, asyncHandler(async (req, res) => {
    res.status(201).json(await registry.create(req.user!, parse(createRiderSchema, req.body)));
  }));
  r.patch('/admin/riders/:id', ...guards.admin, asyncHandler(async (req, res) => {
    res.json(await registry.update(req.user!, req.params.id, parse(updateRiderSchema, req.body)));
  }));
  r.delete('/admin/riders/:id', ...guards.admin, asyncHandler(async (req, res) => {
    await registry.delete(req.user!, req.params.id);
    res.status(204).end();
  }));
  return r;
}
