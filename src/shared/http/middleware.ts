import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';

import type { AuthenticatedUser, Logger, Role, TokenVerifier } from '../application/ports';
import { DomainError, ForbiddenError, UnauthorizedError } from '../domain/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function authenticate(tokens: TokenVerifier): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return next(new UnauthorizedError('Missing bearer token'));
    try {
      req.user = tokens.verify(token);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    if (!roles.includes(req.user.role)) return next(new ForbiddenError(`Requires role: ${roles.join(' or ')}`));
    next();
  };
}

/** Ready-made guard chains handed to every module router. */
export interface Guards {
  authenticated: RequestHandler[];
  staff: RequestHandler[]; // ADMIN or DISPATCHER
  admin: RequestHandler[];
  rider: RequestHandler[];
}

export function createGuards(tokens: TokenVerifier): Guards {
  const auth = authenticate(tokens);
  return {
    authenticated: [auth],
    staff: [auth, requireRole('ADMIN', 'DISPATCHER')],
    admin: [auth, requireRole('ADMIN')],
    rider: [auth, requireRole('RIDER')],
  };
}

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  return schema.parse(data);
}

/** Turns errors into JSON responses and logs why each request failed. */
export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    // the request logger prints res.locals.failure on the request's single log line
    if (err instanceof ZodError) {
      res.locals.failure = `VALIDATION_ERROR: ${err.issues.map((i) => `${i.path.join('.') || '(body)'} ${i.message}`).join('; ')}`;
      res.status(422).json({ error: 'VALIDATION_ERROR', message: 'Invalid request', issues: err.issues });
      return;
    }
    if (err instanceof DomainError) {
      res.locals.failure = `${err.code}: ${err.message}`;
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.locals.failure = `INTERNAL: ${(err as Error)?.message ?? String(err)}`;
    logger.error('http: unhandled error', { method: req.method, url: req.originalUrl, user: req.user?.email, err });
    res.status(500).json({ error: 'INTERNAL', message: 'Internal server error' });
  };
}
