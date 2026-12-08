import type { MiddlewareHandler } from 'hono';
import { type Redactor, redacted } from '../../lib/secret-redaction/index.ts';

export function redactedBodies(redactor: Redactor): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (!c.res.headers.get('content-type')?.includes('application/json')) return;
    const body: unknown = await c.res.clone().json().catch(() => undefined);
    if (body === undefined) return;
    const headers = new Headers(c.res.headers);
    headers.delete('content-length');
    c.res = new Response(JSON.stringify(redacted(body, redactor)), { status: c.res.status, headers });
  };
}
