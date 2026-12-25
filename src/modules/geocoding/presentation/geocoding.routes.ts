import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, type Guards, parse } from '../../../shared/http/middleware';
import type { GeocodingUseCases } from '../application/geocoding.use-cases';

const searchQuery = z.object({
  q: z.string().max(200),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  session: z.string().max(100).optional(),
});
const reverseQuery = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) });
const resolveQuery = z.object({ session: z.string().max(100).optional() });

export function geocodingRoutes(geocoding: GeocodingUseCases, guards: Guards): Router {
  const r = Router();
  r.get('/geocode/search', ...guards.staff, asyncHandler(async (req, res) => {
    const q = parse(searchQuery, req.query);
    const near = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;
    res.json({ provider: geocoding.providerName, results: await geocoding.search(q.q, near, q.session ?? null) });
  }));
  r.get('/geocode/place/:id', ...guards.staff, asyncHandler(async (req, res) => {
    res.json(await geocoding.resolve(req.params.id, parse(resolveQuery, req.query).session ?? null));
  }));
  r.get('/geocode/reverse', ...guards.staff, asyncHandler(async (req, res) => {
    const { lat, lng } = parse(reverseQuery, req.query);
    res.json(await geocoding.reverse({ lat, lng }));
  }));
  return r;
}
