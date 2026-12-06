import { timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { HEALTH_PATH } from './run-routes.ts';

export const TOKEN_NEEDED = 'this route needs the server token';

export function tokenGuard(token: string): MiddlewareHandler {
  const expected = Buffer.from(`Bearer ${token}`);
  return async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === HEALTH_PATH) return next();
    const given = Buffer.from(c.req.header('authorization') ?? '');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
    return c.json({ error: TOKEN_NEEDED }, 401);
  };
}
