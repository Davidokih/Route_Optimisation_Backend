import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Request, RequestHandler, Response } from 'express';
import type { Logger as Pino } from 'pino';
import { pinoHttp } from 'pino-http';

/**
 * One log line per HTTP request: method, URL, status, duration and who made it.
 * 2xx/3xx = info, 4xx = warn, 5xx = error. Health checks are not logged.
 */
export function createRequestLogger(logger: Pino): RequestHandler {
  return pinoHttp({
    logger: logger.child({ module: 'http' }),
    autoLogging: { ignore: (req) => req.url === '/health' },
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    customSuccessMessage: (req, res, ms) => {
      const failure = (res as unknown as Response).locals?.failure as string | undefined;
      return `${req.method} ${(req as Request).originalUrl ?? req.url} -> ${res.statusCode} (${Math.round(ms)} ms)${failure ? ` ${failure}` : ''}`;
    },
    customErrorMessage: (req, res, err) => `${req.method} ${(req as Request).originalUrl ?? req.url} -> ${res.statusCode} failed: ${err.message}`,
    customProps: (req: IncomingMessage) => {
      const user = (req as Request).user;
      return user ? { user: user.riderId ?? user.staffCode ?? user.email, role: user.role } : {};
    },
    serializers: {
      req: (req: { method: string; url: string; remoteAddress?: string }) => ({ method: req.method, url: req.url, ip: req.remoteAddress }),
      res: (res: ServerResponse & { statusCode: number }) => ({ status: res.statusCode }),
    },
    quietReqLogger: true,
    wrapSerializers: false,
  }) as unknown as RequestHandler;
}
