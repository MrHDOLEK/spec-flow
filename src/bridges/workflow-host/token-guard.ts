import { timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { RouteTable } from '../../core/process-engine/api/index.ts';
import { openPaths } from './route-allow-list.ts';

export const TOKEN_NEEDED = 'this route needs the server token';

export function tokenGuard(token: string, routes: RouteTable): MiddlewareHandler {
  const expected = Buffer.from(`Bearer ${token}`);
  const open = openPaths(routes);
  return async (c, next) => {
    if (open(c.req.method, c.req.path)) return next();
    const given = Buffer.from(c.req.header('authorization') ?? '');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
    return c.json({ error: TOKEN_NEEDED }, 401);
  };
}
