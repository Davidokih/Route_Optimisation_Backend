import { Router } from 'express';
import { z } from 'zod';

import type { Role } from '../../../shared/application/ports';
import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { AuthUseCases } from '../application/auth.use-cases';

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

/** One login endpoint per account type / console. */
const REALMS: Record<string, Role> = { admin: 'ADMIN', dispatcher: 'DISPATCHER', rider: 'RIDER' };

export function authRoutes(auth: AuthUseCases, guards: Guards): Router {
  const r = Router();
  r.post('/auth/:realm(admin|dispatcher|rider)/login', asyncHandler(async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    res.json(await auth.login(REALMS[req.params.realm], email, password));
  }));
  r.get('/auth/me', ...guards.authenticated, asyncHandler(async (req, res) => res.json(await auth.me(req.user!))));
  return r;
}
