import { timingSafeEqual } from 'node:crypto';

import { Router } from 'express';
import { z } from 'zod';

import { ForbiddenError } from '../../../shared/domain/errors';
import { asyncHandler, parse } from '../../../shared/http/middleware';
import type { AdminUseCases } from '../application/admin.use-cases';

const setupSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().max(30).optional(),
  password: z.string().min(8).max(100),
  setupToken: z.string().optional(),
});

const sameSecret = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * First-run setup: the platform owner creates the first super admin from the admin
 * console. Public, but only works while no administrator exists. When SETUP_TOKEN
 * is configured (recommended on any server reachable by others) it must be supplied.
 */
export function setupRoutes(admins: AdminUseCases, setupToken: string | undefined): Router {
  const r = Router();
  r.get('/setup/status', asyncHandler(async (_req, res) => {
    res.json({ needsSetup: await admins.needsSetup(), tokenRequired: !!setupToken });
  }));
  r.post('/setup/admin', asyncHandler(async (req, res) => {
    const { setupToken: supplied, ...input } = parse(setupSchema, req.body);
    if (setupToken && !(supplied && sameSecret(supplied, setupToken))) throw new ForbiddenError('Invalid setup token');
    res.status(201).json(await admins.createFirstSuperAdmin(input));
  }));
  return r;
}
