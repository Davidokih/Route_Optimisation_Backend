import 'dotenv/config';

import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  /** trace shows every GPS ping too; debug shows every action; info is quieter. */
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('debug'),
  /** Coloured one-line logs in the terminal (set false for JSON lines, e.g. in production). */
  LOG_PRETTY: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Optional: also append every log line as JSON to this file. */
  LOG_FILE: z.string().optional().transform((v) => v || undefined),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required (MongoDB Atlas connection string)'),
  MONGODB_DB: z.string().default('route_optimization'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_PREFIX: z.string().default('rop:'),
  ROUTE_CALCULATOR_URL: z.string().default('http://localhost:8000'),
  ROUTE_CALCULATOR_API_KEY: z.string().default('dev-solver-key'),
  /** Address autocomplete: Google Places (most accurate) > Mapbox > free OpenStreetMap when both are empty. */
  GOOGLE_MAPS_API_KEY: z.string().optional().transform((v) => v || undefined),
  MAPBOX_TOKEN: z.string().optional().transform((v) => v || undefined),
  /** Self-hosted OSRM (Lagos graph) for rider navigation; empty = public OSRM demo server. */
  OSRM_URL: z.string().optional().transform((v) => v || undefined),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  /** Optional secret required by the first-run admin setup screen (recommended on shared servers). */
  SETUP_TOKEN: z.string().min(8).optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}\nCopy backend/.env.example to backend/.env and fill it in.`);
  }
  return parsed.data;
}
