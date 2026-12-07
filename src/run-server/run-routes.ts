import { registerApiRoute } from '@mastra/core/server';
import type { Context, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AnswerResult } from '../flow-contracts/remote-owner.ts';
import type { PromptAnswer, ViewEvent } from '../flow-contracts/run-view.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import type { RunStore } from '../mastra/workflows/run-store.ts';
import { followProgress } from '../run-progress/progress-follow.ts';
import { progressLogPath } from '../run-progress/progress-log.ts';
import { markdownHoldsSecret } from '../run-view/guarded-markdown.ts';
import type { ServedRuns } from './served-runs.ts';

export const HEALTH_PATH = '/health';
export const RUNS_PATH = '/spec-run/runs';
export const HISTORY_LINES = 200;
const PROGRESS_POLL_MS = 250;

export type RunRoutesPlace = { served: ServedRuns; store: RunStore; redactor: Redactor; home: string; pollMs?: number };

const answerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('question'),
    answers: z.array(z.object({ id: z.string(), key: z.string(), words: z.string() })),
  }),
  z.object({ kind: z.literal('permission'), answer: z.enum(['allow', 'deny']) }),
  z.object({ kind: z.literal('words'), words: z.string() }),
]);

const lineSchema = z.object({ line: z.string().min(1) });

const interruptSchema = z.object({ owner: z.string().min(1) });

const ANSWER_STATUS: Record<AnswerResult['kind'], 200 | 400 | 404 | 409> = {
  taken: 200,
  'answered-before': 409,
  'unknown-prompt': 404,
  refused: 400,
};

export function redacted<T>(value: T, redactor: Redactor): T {
  if (typeof value === 'string') return redactor.redact(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redacted(entry, redactor)) as T;
  if (value instanceof Date) return value;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redacted(entry, redactor)])) as T;
  }
  return value;
}

export function followerEvent(event: ViewEvent, redactor: Redactor): ViewEvent | undefined {
  if (event.kind === 'text-delta') return undefined;
  const shown = redacted(event, redactor);
  if (shown.kind === 'text' && markdownHoldsSecret(shown.text, redactor)) return { ...shown, plain: true };
  return shown;
}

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

async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T | undefined> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  return parsed.success ? parsed.data : undefined;
}

function progressStream(c: Context, place: RunRoutesPlace, specId: string): Response {
  const stop = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => stop.abort(), { once: true });
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ViewEvent) => {
        const shown = followerEvent(event, place.redactor);
        if (shown && !stop.signal.aborted && !cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(shown)}\n\n`));
      };
      const unfollow = place.served.follow(specId, send);
      const path = progressLogPath(place.home, specId);
      const print = (line: string) => send({ kind: 'line', line });
      void followProgress({ path, print, signal: stop.signal, lines: HISTORY_LINES, pollMs: place.pollMs ?? PROGRESS_POLL_MS }).finally(() => {
        unfollow();
        if (!cancelled) controller.close();
      });
    },
    cancel() {
      cancelled = true;
      stop.abort();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
}

export function runRoutes(place: RunRoutesPlace) {
  const json = (c: Context, body: unknown, status: 200 | 400 | 404 | 409 = 200) => c.json(redacted(body, place.redactor), status);
  return [
    registerApiRoute(HEALTH_PATH, {
      method: 'GET',
      requiresAuth: false,
      handler: (c) => json(c, { status: 'ok', runs: place.served.count() }),
    }),
    registerApiRoute(RUNS_PATH, {
      method: 'GET',
      handler: async (c) => json(c, await place.served.rows(place.store)),
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/prompts`, {
      method: 'GET',
      handler: (c) => json(c, place.served.prompts(c.req.param('spec'))),
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/prompts/:id`, {
      method: 'POST',
      handler: async (c) => {
        const answer: PromptAnswer | undefined = await bodyOf(c, answerSchema);
        if (!answer) return json(c, { kind: 'refused', message: 'the body is not an answer' }, 400);
        const result = place.served.answer(c.req.param('spec'), c.req.param('id'), answer);
        return json(c, result, ANSWER_STATUS[result.kind]);
      },
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/lines`, {
      method: 'POST',
      handler: async (c) => {
        const body = await bodyOf(c, lineSchema);
        if (!body) return json(c, { reply: 'the body holds no line' }, 400);
        return json(c, { reply: place.served.tell(c.req.param('spec'), body.line) });
      },
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/interrupt`, {
      method: 'POST',
      handler: async (c) => {
        const body = await bodyOf(c, interruptSchema);
        if (!body) return json(c, { reply: 'the body names no owner' }, 400);
        return json(c, { reply: place.served.interrupt(c.req.param('spec'), body.owner) });
      },
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/mode`, {
      method: 'POST',
      handler: (c) => json(c, { reply: place.served.switchMode(c.req.param('spec')) }),
    }),
    registerApiRoute(`${RUNS_PATH}/:spec/progress`, {
      method: 'GET',
      handler: (c) => progressStream(c, place, c.req.param('spec')),
    }),
  ];
}
