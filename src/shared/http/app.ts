import cors from 'cors';
import express, { type Express, type RequestHandler, type Router } from 'express';
import helmet from 'helmet';

import type { Logger } from '../application/ports';
import { createErrorHandler } from './middleware';

/** Builds the Express app and mounts every module's router under /api. */
export function createHttpApp(moduleRouters: Router[], corsOrigins: string[], logger: Logger, requestLogger: RequestHandler): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLogger);
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'backend' }));
  for (const router of moduleRouters) app.use('/api', router);
  app.use((_req, res) => {
    res.locals.failure = 'NOT_FOUND: no such route';
    res.status(404).json({ error: 'NOT_FOUND', message: 'Route not found' });
  });
  app.use(createErrorHandler(logger));
  return app;
}
