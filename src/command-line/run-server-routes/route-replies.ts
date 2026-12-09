import { z } from 'zod';
import { type AnswerResult, type JsonStatus, type ProcessExecutions, type PromptAnswer, type RouteReply, type RouteRequest, SUBJECT_PARAM, type ViewEvent } from '../../core/process-engine/api/index.ts';
import { type Redactor, redacted } from '../../lib/secret-redaction/index.ts';
import { withStoredKeys } from '../../processes/spec-flow/api/index.ts';
import { followerEvent, type SecretCheck } from './follower-events.ts';

export const PROMPT_PARAM = 'id';

export type ReplyPlace = {
  executions: ProcessExecutions;
  rows(): Promise<unknown>;
  redactor: Redactor;
  holdsSecret: SecretCheck;
  followLines(key: string, print: (line: string) => void, signal: AbortSignal): Promise<void>;
};

export type RouteReplies = Readonly<Record<'health' | 'rows' | 'prompts' | 'answer' | 'lines' | 'interrupt' | 'mode' | 'progress', (request: RouteRequest) => Promise<RouteReply>>>;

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

const ANSWER_STATUS: Record<AnswerResult['kind'], JsonStatus> = {
  taken: 200,
  'answered-before': 409,
  'unknown-prompt': 404,
  refused: 400,
};

async function bodyOf<T>(request: RouteRequest, schema: z.ZodType<T>): Promise<T | undefined> {
  const parsed = schema.safeParse(await request.json());
  return parsed.success ? parsed.data : undefined;
}

function keyOf(request: RouteRequest, name: string = SUBJECT_PARAM): string {
  return request.param(name) ?? '';
}

function progressStream(place: ReplyPlace, request: RouteRequest): RouteReply {
  const key = keyOf(request);
  const stop = new AbortController();
  request.signal.addEventListener('abort', () => stop.abort(), { once: true });
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ViewEvent) => {
        const shown = followerEvent(event, place.redactor, place.holdsSecret);
        if (shown && !stop.signal.aborted && !cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(withStoredKeys(shown))}\n\n`));
      };
      const unfollow = place.executions.follow(key, send);
      void place
        .followLines(key, (line) => send({ kind: 'line', line }), stop.signal)
        .finally(() => {
          unfollow();
          if (!cancelled) controller.close();
        });
    },
    cancel() {
      cancelled = true;
      stop.abort();
    },
  });
  return { kind: 'stream', body, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } };
}

export function routeReplies(place: ReplyPlace): RouteReplies {
  const json = async (body: unknown, status: JsonStatus = 200): Promise<RouteReply> => ({ kind: 'json', status, body: redacted(body, place.redactor) });
  const { executions } = place;
  return {
    health: () => json({ status: 'ok', runs: executions.count() }),
    rows: async () => json(withStoredKeys(await place.rows())),
    prompts: (request) => json(withStoredKeys(executions.prompts(keyOf(request)))),
    answer: async (request) => {
      const answer: PromptAnswer | undefined = await bodyOf(request, answerSchema);
      if (!answer) return json({ kind: 'refused', message: 'the body is not an answer' }, 400);
      const result = executions.answer(keyOf(request), keyOf(request, PROMPT_PARAM), answer);
      return json(result, ANSWER_STATUS[result.kind]);
    },
    lines: async (request) => {
      const body = await bodyOf(request, lineSchema);
      if (!body) return json({ reply: 'the body holds no line' }, 400);
      return json({ reply: executions.tell(keyOf(request), body.line) });
    },
    interrupt: async (request) => {
      const body = await bodyOf(request, interruptSchema);
      if (!body) return json({ reply: 'the body names no owner' }, 400);
      return json({ reply: executions.interrupt(keyOf(request), body.owner) });
    },
    mode: (request) => json({ reply: executions.switchMode(keyOf(request)) }),
    progress: async (request) => progressStream(place, request),
  };
}
