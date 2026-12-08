import type { Context, MiddlewareHandler } from 'hono';
import { HOST_KEY_PARAM, type HostRole, type RouteTable, type ServedRoute, SUBJECT_PARAM, type SubjectForm } from '../../core/process-engine/api/index.ts';
import type { EngineResult } from '../../mastra/workflows/run-engine.ts';
import type { HostedWorkflows } from './served-wiring.ts';

const NOT_ALLOWED = 'this path is not on the server allow list';
const START_NEEDS_RUN = 'start-async needs the runId that create-run gave';
const START_TWICE = 'this workflow run is already starting';

const CANCELED = 'canceled';
const PARAM = /:([A-Za-z]+)/g;
const PARAM_PART = '(?<$1>[^/]+)';
const START_INPUT = 'inputData';

type CompiledRoute = { readonly route: ServedRoute; readonly method: string; readonly pattern: RegExp };

export type AllowVerdict = { readonly kind: 'pass' } | { readonly kind: 'refused'; readonly status: 400 | 403; readonly error: string };

export type AllowList = (method: string, path: string) => AllowVerdict;

function fullPath(route: ServedRoute, hostPath: string): string {
  return route.kind === 'host' ? `${hostPath}${route.path}` : route.path;
}

function compiled(route: ServedRoute, hostPath: string): CompiledRoute {
  return { route, method: route.method, pattern: new RegExp(`^${fullPath(route, hostPath).replace(PARAM, PARAM_PART)}$`) };
}

function matchOf(route: CompiledRoute, method: string, path: string): RegExpExecArray | null {
  return method === route.method ? route.pattern.exec(path) : null;
}

function decodedPart(part: string | undefined): string | undefined {
  try {
    return decodeURIComponent(part ?? '');
  } catch {
    return undefined;
  }
}

export function allowListOf(routes: RouteTable, form: SubjectForm, hostPath: string): AllowList {
  const table = routes.map((route) => compiled(route, hostPath));
  return (method, path) => {
    const match = table.map((route) => matchOf(route, method, path)).find((found) => found !== null);
    if (!match) return { kind: 'refused', status: 403, error: NOT_ALLOWED };
    const subject = match.groups?.[SUBJECT_PARAM];
    if (subject === undefined) return { kind: 'pass' };
    const decoded = decodedPart(subject);
    return form.holds(decoded) ? { kind: 'pass' } : { kind: 'refused', status: 400, error: form.refusal(decoded ?? subject) };
  };
}

export function openPaths(routes: RouteTable): (method: string, path: string) => boolean {
  const open = routes.filter((route) => route.kind === 'own' && route.open).map((route) => compiled(route, ''));
  return (method, path) => open.some((route) => matchOf(route, method, path) !== null);
}

export function routeAllowList(routes: RouteTable, form: SubjectForm, hostPath: string): MiddlewareHandler {
  const allowed = allowListOf(routes, form, hostPath);
  return async (c, next) => {
    const verdict = allowed(c.req.method, c.req.path);
    return verdict.kind === 'pass' ? next() : c.json({ error: verdict.error }, verdict.status);
  };
}

async function withOwnEnd(response: Response, ownEnd: EngineResult): Promise<Response> {
  const body = (await response.clone().json().catch(() => undefined)) as { status?: string } | undefined;
  if (body?.status !== CANCELED) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify({ ...body, result: ownEnd }), { status: response.status, headers });
}

function roleRoute(routes: RouteTable, role: HostRole, hostPath: string): CompiledRoute | undefined {
  const route = routes.find((candidate) => candidate.kind === 'host' && candidate.role === role);
  return route ? compiled(route, hostPath) : undefined;
}

function startSubject(route: ServedRoute, body: unknown): unknown {
  const input = (body as Record<string, unknown> | undefined)?.[START_INPUT] as Record<string, unknown> | undefined;
  return route.kind === 'host' && route.subjectField !== undefined ? input?.[route.subjectField] : undefined;
}

function matches(route: CompiledRoute | undefined, c: Context): RegExpExecArray | null {
  return route ? matchOf(route, c.req.method, c.req.path) : null;
}

export function runRequests(served: HostedWorkflows, routes: RouteTable, form: SubjectForm, hostPath: string): MiddlewareHandler {
  const start = roleRoute(routes, 'start', hostPath);
  const cancel = roleRoute(routes, 'cancel', hostPath);
  return async (c, next) => {
    if (start && matches(start, c)) {
      const runId = c.req.query('runId');
      if (!runId) return c.json({ error: START_NEEDS_RUN }, 400);
      const body: unknown = await c.req.raw.clone().json().catch(() => undefined);
      const subject = startSubject(start.route, body);
      if (!form.holds(subject)) return c.json({ error: form.refusal(subject) }, 400);
      const answer = await served.starting(runId, () => next());
      if (answer.kind === 'busy') return c.json({ error: START_TWICE }, 409);
      if (answer.ownEnd) c.res = await withOwnEnd(c.res, answer.ownEnd);
      return;
    }
    const cancelled = matches(cancel, c);
    const hostKey = cancelled ? decodedPart(cancelled.groups?.[HOST_KEY_PARAM]) : undefined;
    if (hostKey !== undefined) await served.cancel(hostKey);
    return next();
  };
}
