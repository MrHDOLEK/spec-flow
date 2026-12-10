import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ExecutionStore, ExecutionStoreFactory, StateCodec, StoredExecution } from '#engine/storage';
import type { LivenessRow } from '#engine/io';
import { type ProcessExecutions, type RouteRequest, SUBJECT_PARAM } from '#engine/api';
import type { AskedQuestion, HostedRow, OpenPrompt, ViewEvent } from '#engine/values';
import { actorShapes, askedQuestions, newSnapshot, type RunSnapshot, withEngineKeys, withStoredKeys } from '#processes/spec-flow/values';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { routeReplies } from '#command-line/run-server-routes';
import { CollectorExporter, EVENT_METADATA } from '#bridges/trace-export';
import { otlpReceiver, type OtlpReceiver } from '#bridges/trace-export/otlp-receiver.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';

const AT = new Date('2026-12-09T10:00:00.000Z');

const ENGINE_QUESTION: AskedQuestion = {
  id: 'Q1',
  options: [{ key: 'a', label: 'One file', description: 'all in one place', humanLabel: 'Jeden plik', humanDescription: 'wszystko w jednym miejscu' }],
  recommended: 'a',
  kind: 'layout',
  humanText: 'Który układ?',
};

const PROMPT: OpenPrompt = {
  id: 'p1',
  subject: 'ZZ-1',
  agentKey: 'analyst',
  kind: 'question',
  questions: [{ id: 'Q1', text: 'Which layout?', options: ENGINE_QUESTION.options, recommended: 'a', humanText: 'Który układ?' }],
};

const VIEW_EVENTS: readonly { readonly event: ViewEvent; readonly stored: string }[] = [
  { event: { kind: 'text-delta', agentKey: 'analyst', delta: 'Hel' }, stored: '{"kind":"text-delta","owner":"analyst","delta":"Hel"}' },
  { event: { kind: 'text', agentKey: 'analyst', text: 'A finding.', plain: true }, stored: '{"kind":"text","owner":"analyst","text":"A finding.","plain":true}' },
  {
    event: { kind: 'tool-call', agentKey: 'S1', id: 't1', name: 'Read', shortForm: 'a.md', parent: 'task-1' },
    stored: '{"kind":"tool-call","owner":"S1","id":"t1","name":"Read","summary":"a.md","parent":"task-1"}',
  },
  { event: { kind: 'tool-result', agentKey: 'S1', id: 't1', ok: true, shortForm: 'line one' }, stored: '{"kind":"tool-result","owner":"S1","id":"t1","ok":true,"summary":"line one"}' },
  {
    event: { kind: 'row', row: { agentKey: 'S1', subject: 'ZZ-1', stage: 'developer', lane: 'S1', step: 'slice', usedTokens: 120_000, limitTokens: 500_000, costUsd: 0.42, lastEventAt: AT } },
    stored:
      '{"kind":"row","row":{"owner":"S1","specId":"ZZ-1","actor":"developer","slice":"S1","step":"slice","usedTokens":120000,"limitTokens":500000,"costUsd":0.42,"lastEventAt":"2026-12-09T10:00:00.000Z"}}',
  },
  { event: { kind: 'row-ended', agentKey: 'S1' }, stored: '{"kind":"row-ended","owner":"S1"}' },
  { event: { kind: 'line', line: '2026-12-09 10:00:00 analyst work: started' }, stored: '{"kind":"line","line":"2026-12-09 10:00:00 analyst work: started"}' },
  {
    event: { kind: 'prompt', prompt: PROMPT },
    stored:
      '{"kind":"prompt","prompt":{"id":"p1","specId":"ZZ-1","owner":"analyst","kind":"question","questions":[{"id":"Q1","text":"Which layout?","options":[{"key":"a","label":"One file","description":"all in one place","ownerLabel":"Jeden plik","ownerDescription":"wszystko w jednym miejscu"}],"recommended":"a","ownerText":"Który układ?"}]}}',
  },
  { event: { kind: 'prompt-closed', id: 'p1' }, stored: '{"kind":"prompt-closed","id":"p1"}' },
  { event: { kind: 'mode', mode: 'plan' }, stored: '{"kind":"mode","mode":"plan"}' },
  { event: { kind: 'done', agentKey: 'S1' }, stored: '{"kind":"done","owner":"S1"}' },
  { event: { kind: 'pane-opened', agentKey: 'analyst' }, stored: '{"kind":"pane-opened","owner":"analyst"}' },
  { event: { kind: 'side-turn', busy: true }, stored: '{"kind":"side-turn","busy":true}' },
  { event: { kind: 'title', text: 'ZZ-1 · fix login' }, stored: '{"kind":"title","text":"ZZ-1 · fix login"}' },
];

const HOSTED_ROW: HostedRow = {
  subject: 'ZZ-1',
  rowId: 'ZZ-1-run',
  status: 'running',
  step: 'work',
  lastEventAt: AT.toISOString(),
  meters: [{ agentKey: 'S1', usedTokens: 120_000, limitTokens: 500_000 }],
  openPrompts: 1,
};

const STORED_HOSTED_ROWS =
  '[{"specId":"ZZ-1","runId":"ZZ-1-run","status":"running","step":"work","lastEventAt":"2026-12-09T10:00:00.000Z","meters":[{"owner":"S1","usedTokens":120000,"limitTokens":500000}],"openPrompts":1}]';

const PERMISSION_PROMPT: OpenPrompt = {
  id: 'p2',
  subject: 'ZZ-1',
  agentKey: 'S1',
  kind: 'permission',
  permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h1', title: 'Bash ls' },
  minutes: 5,
};

const STORED_PROMPTS = '[{"id":"p2","specId":"ZZ-1","owner":"S1","kind":"permission","permission":{"tool":"Bash","inputText":"ls","inputHash":"h1","title":"Bash ls"},"minutes":5}]';

const LIVENESS_ROW: LivenessRow = { subject: 'ZZ-1', agentKey: 'S1', step: 'slice', lastActivity: AT, stallSecondsLeft: 1200 };

const STORED_LIVENESS = '[{"specId":"ZZ-1","owner":"S1","step":"slice","lastActivity":"2026-12-09T10:00:00.000Z","stallSecondsLeft":1200}]';

const ASK_OWNER_INPUT =
  '{"questions":[{"id":"Q1","ownerText":"Który układ?","options":[{"key":"a","label":"One file","description":"all in one place","ownerLabel":"Jeden plik","ownerDescription":"wszystko w jednym miejscu"}],"recommended":"a","kind":"layout"}]}';

const ENGINE_ASKED =
  '[{"id":"Q1","humanText":"Który układ?","options":[{"key":"a","label":"One file","description":"all in one place","humanLabel":"Jeden plik","humanDescription":"wszystko w jednym miejscu"}],"recommended":"a","kind":"layout"}]';

const STORED_ROW_DATA =
  '{"runId":"ZZ-1-run","specId":"ZZ-1","status":"running","pid":4242,"actor":"","step":"","openQuestions":[],"queue":[{"kind":"question","owner":"analyst","noteActor":"analyst","sessionId":"s-1","questions":[{"id":"Q1","options":[{"key":"a","label":"One file","description":"all in one place","ownerLabel":"Jeden plik","ownerDescription":"wszystko w jednym miejscu"}],"recommended":"a","kind":"layout","ownerText":"Który układ?"}]}],"sessions":{},"writtenLines":[],"checkedAt":"2026-12-09T10:00:00.000Z","checkedCounts":{},"auto":false,"findings":{},"postmortem":"none"}';

const receivers: OtlpReceiver[] = [];

afterEach(async () => {
  for (const receiver of receivers.splice(0)) await receiver.close();
});

class RecordedStores implements ExecutionStoreFactory {
  readonly rows: StoredExecution[] = [];

  open<State>(_table: string, codec: StateCodec<State>): ExecutionStore<State> {
    const rows = this.rows;
    return {
      latest: async (key) => {
        const row = rows.findLast((saved) => saved.key === key);
        return row === undefined ? undefined : codec.decode(row.data);
      },
      save: async (state) => {
        rows.push(codec.encode(state));
      },
      every: async () => rows.map((row) => codec.decode(row.data)),
    };
  }
}

function servedExecutions(events: readonly ViewEvent[], prompts: readonly OpenPrompt[]): ProcessExecutions {
  return {
    count: () => 1,
    prompts: () => [...prompts],
    answer: () => ({ kind: 'unknown-prompt' }),
    tell: () => '',
    interrupt: () => '',
    switchMode: () => '',
    follow: (_key, listener) => {
      for (const event of events) listener(event);
      return () => undefined;
    },
  };
}

function replies(events: readonly ViewEvent[], prompts: readonly OpenPrompt[], rows: readonly HostedRow[]) {
  return routeReplies({
    executions: servedExecutions(events, prompts),
    rows: async () => rows,
    redactor: new SecretRedactor(),
    holdsSecret: () => false,
    followLines: async () => undefined,
  });
}

function subjectRequest(): RouteRequest {
  return { param: (name) => (name === SUBJECT_PARAM ? 'ZZ-1' : undefined), json: async () => ({}), signal: new AbortController().signal };
}

async function jsonBody(reply: Promise<{ kind: string; body?: unknown }>): Promise<string> {
  return JSON.stringify((await reply).body);
}

function engineFromStored(stored: string): unknown {
  return withEngineKeys(JSON.parse(stored));
}

function asJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

type OtlpBody = { resourceSpans?: { scopeSpans?: { spans?: { attributes?: { key: string; value: { stringValue?: string } }[] }[] }[] }[] };

function livenessValues(receiver: OtlpReceiver): string[] {
  return receiver.received
    .flatMap((request) => (JSON.parse(request.body) as OtlpBody).resourceSpans ?? [])
    .flatMap((resource) => resource.scopeSpans ?? [])
    .flatMap((scope) => scope.spans ?? [])
    .flatMap((span) => span.attributes ?? [])
    .filter((attribute) => attribute.key.endsWith(EVENT_METADATA.liveness))
    .map((attribute) => attribute.value.stringValue ?? '');
}

describe('serialized keys', () => {
  it.each(VIEW_EVENTS)('view event $event.kind: serializes with the stored names, in the stored order', ({ event, stored }) => {
    const serialized = JSON.stringify(withStoredKeys(event));

    expect(serialized).toBe(stored);
  });

  it.each(VIEW_EVENTS)('view event $event.kind: reads back with the engine names', ({ event, stored }) => {
    const read = engineFromStored(stored);

    expect(read).toEqual(asJson(event));
  });

  it('progress stream: sends a row as one SSE payload with the stored names', async () => {
    const [row] = VIEW_EVENTS.filter(({ event }) => event.kind === 'row');
    const reply = await replies([row?.event as ViewEvent], [], []).progress(subjectRequest());

    const payload = reply.kind === 'stream' ? await new Response(reply.body).text() : '';

    expect(payload).toBe(`data: ${row?.stored}\n\n`);
  });

  it('rows route: sends the hosted rows with the stored names', async () => {
    const body = await jsonBody(replies([], [], [HOSTED_ROW]).rows(subjectRequest()));

    expect([body, engineFromStored(STORED_HOSTED_ROWS)]).toEqual([STORED_HOSTED_ROWS, [HOSTED_ROW]]);
  });

  it('prompts route: sends the open prompts with the stored names', async () => {
    const body = await jsonBody(replies([], [PERMISSION_PROMPT], []).prompts(subjectRequest()));

    expect([body, engineFromStored(STORED_PROMPTS)]).toEqual([STORED_PROMPTS, [PERMISSION_PROMPT]]);
  });

  it('heartbeat: the collector gets the liveness rows with the stored names', async () => {
    const receiver = await otlpReceiver();
    receivers.push(receiver);
    const exporter = new CollectorExporter({ endpoint: receiver.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), hostWorkflowId: 'specRun' });

    exporter.init({});
    exporter.startHeartbeat(3600, () => [LIVENESS_ROW]);
    const sent = await vi.waitFor(async () => {
      await exporter.flush();
      const values = livenessValues(receiver);
      if (values.length === 0) throw new Error('no heartbeat yet');
      return values;
    });
    await exporter.shutdown();

    expect(sent).toEqual([STORED_LIVENESS]);
  });

  it('ask_owner: the input with the stored names becomes questions with the engine names', () => {
    const input = z.object(actorShapes.ask_owner).parse(JSON.parse(ASK_OWNER_INPUT));

    const asked = JSON.stringify(askedQuestions(input.questions));

    expect(asked).toBe(ENGINE_ASKED);
  });

  it('stored row: the codec writes the questions of the queue with the stored names', async () => {
    const stores = new RecordedStores();
    const snapshot: RunSnapshot = {
      ...newSnapshot('ZZ-1', false, { runId: 'ZZ-1-run', pid: 4242, at: AT.toISOString() }),
      queue: [{ kind: 'question', owner: 'analyst', noteActor: 'analyst', sessionId: 's-1', questions: [ENGINE_QUESTION] }],
    };

    await runStoreOf(stores).save(snapshot);

    expect(stores.rows).toEqual([{ id: 'ZZ-1-run', key: 'ZZ-1', status: 'running', pid: 4242, data: STORED_ROW_DATA }]);
  });

  it('stored row: the codec reads the questions of the queue back with the engine names', async () => {
    const stores = new RecordedStores();
    stores.rows.push({ id: 'ZZ-1-run', key: 'ZZ-1', status: 'running', pid: 4242, data: STORED_ROW_DATA });

    const read = await runStoreOf(stores).latest('ZZ-1');

    expect(read?.queue).toEqual([{ kind: 'question', owner: 'analyst', noteActor: 'analyst', sessionId: 's-1', questions: [ENGINE_QUESTION] }]);
  });
});
