import { Router } from 'express';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import { listQuerySchema } from '../../../shared/http/validation';
import type { AuditService } from '../application/audit.service';

export function auditRoutes(audit: AuditService, guards: Guards): Router {
  const r = Router();
  r.get('/admin/audit', ...guards.admin, asyncHandler(async (req, res) => res.json(await audit.list(parse(listQuerySchema, req.query).limit))));
  return r;
}
