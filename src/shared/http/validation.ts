import { z } from 'zod';

export const coordinateSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  status: z.string().optional(),
  outcome: z.string().optional(),
});
