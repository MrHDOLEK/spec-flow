import type { Context, MiddlewareHandler } from 'hono';
import { badSpecId, isSpecId } from '../processes/spec-flow/values/index.ts';
import { HEALTH_PATH, RUNS_PATH } from './run-routes.ts';
import type { EngineResult } from '../mastra/workflows/run-engine.ts';
import type { ServedRuns } from './served-runs.ts';

export const WORKFLOW_PATH = '/api/workflows/specRun';

type Allowed = { method: string; path: RegExp };

const SPEC_PART = '([^/]+)';
const RUN_PART = '([^/]+)';

const SPEC_ROUTES: Allowed[] = [
  { method: 'GET', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/prompts$`) },
  { method: 'POST', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/prompts/[^/]+$`) },
  { method: 'POST', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/lines$`) },
  { method: 'POST', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/interrupt$`) },
  { method: 'POST', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/mode$`) },
  { method: 'GET', path: new RegExp(`^${RUNS_PATH}/${SPEC_PART}/progress$`) },
];

const START_ASYNC: Allowed = { method: 'POST', path: new RegExp(`^${WORKFLOW_PATH}/start-async$`) };
const CANCEL: Allowed = { method: 'POST', path: new RegExp(`^${WORKFLOW_PATH}/runs/${RUN_PART}/cancel$`) };

const OTHER_ROUTES: Allowed[] = [
  { method: 'GET', path: new RegExp(`^${HEALTH_PATH}$`) },
  { method: 'GET', path: new RegExp(`^${RUNS_PATH}$`) },
  { method: 'POST', path: new RegExp(`^${WORKFLOW_PATH}/create-run$`) },
  START_ASYNC,
  { method: 'GET', path: new RegExp(`^${WORKFLOW_PATH}/runs$`) },
  { method: 'GET', path: new RegExp(`^${WORKFLOW_PATH}/runs/${RUN_PART}$`) },
  CANCEL,
  { method: 'POST', path: new RegExp(`^${WORKFLOW_PATH}/observe$`) },
];

export const NOT_ALLOWED = 'this path is not on the server allow list';
export const START_NEEDS_RUN = 'start-async needs the runId that create-run gave';
const START_TWICE = 'this workflow run is already starting';

const CANCELED = 'canceled';

async function withOwnEnd(response: Response, ownEnd: EngineResult): Promise<Response> {
  const body = (await response.clone().json().catch(() => undefined)) as { status?: string } | undefined;
  if (body?.status !== CANCELED) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify({ ...body, result: ownEnd }), { status: response.status, headers });
}

function matches(route: Allowed, c: Context): RegExpExecArray | null {
  return c.req.method === route.method ? route.path.exec(c.req.path) : null;
}

function decodedPart(part: string | undefined): string | undefined {
  try {
    return decodeURIComponent(part ?? '');
  } catch {
    return undefined;
  }
}

export function routeAllowList(): MiddlewareHandler {
  return async (c, next) => {
    const spec = SPEC_ROUTES.map((route) => matches(route, c)).find((match) => match !== null);
    if (spec) {
      const specId = decodedPart(spec[1]);
      return isSpecId(specId) ? next() : c.json({ error: badSpecId(specId ?? spec[1]) }, 400);
    }
    if (OTHER_ROUTES.some((route) => matches(route, c) !== null)) return next();
    return c.json({ error: NOT_ALLOWED }, 403);
  };
}

export function runRequests(served: ServedRuns): MiddlewareHandler {
  return async (c, next) => {
    if (matches(START_ASYNC, c)) {
      const runId = c.req.query('runId');
      if (!runId) return c.json({ error: START_NEEDS_RUN }, 400);
      const body: unknown = await c.req.raw.clone().json().catch(() => undefined);
      const specId = (body as { inputData?: { specId?: unknown } } | undefined)?.inputData?.specId;
      if (!isSpecId(specId)) return c.json({ error: badSpecId(specId) }, 400);
      const answer = await served.starting(runId, () => next());
      if (answer.kind === 'busy') return c.json({ error: START_TWICE }, 409);
      if (answer.ownEnd) c.res = await withOwnEnd(c.res, answer.ownEnd);
      return;
    }
    const cancel = matches(CANCEL, c);
    const runId = cancel ? decodedPart(cancel[1]) : undefined;
    if (runId !== undefined) await served.cancel(runId);
    return next();
  };
}
