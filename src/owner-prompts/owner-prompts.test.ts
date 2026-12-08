import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { suspendLine, type Suspension } from '../run-stops/named-stops.ts';
import type { WaitingQuestion } from '../run-stops/owner-waits.ts';
import { answerPolicyNamed } from '../core/process-engine/api/index.ts';
import { DEFAULT_WAIT_FOR } from '../core/process-engine/values/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { AUTONOMY, REQUEST_KIND } from '../processes/spec-flow/values/index.ts';
import { type AskedQuestion, askOwner, OWNER_AWAY, QUESTION_WITHDRAWN, type ClarifyRecord, type RunSuspender } from './ask-owner.ts';
import { OWNER_WORDS_DETAIL } from '../mastra/workflows/owner-interrupt.ts';
import { hangupHandler, type HangupSignal } from './hangup.ts';
import { LineTerminal } from './owner-terminal.ts';
import { checkWords } from './owner-words.ts';
import { permissionReply } from './permission-reply.ts';
import {
  PromptQueue,
  type ChosenAnswer,
  type OwnerTerminal,
  type PermissionAnswer,
  type ShownPermission,
  type ShownQuestion,
} from './prompt-queue.ts';

const AUTO_CHOICE = answerPolicyNamed(specFlow, AUTONOMY.auto);

function autoWaits(waitFor: readonly string[] = DEFAULT_WAIT_FOR): (question: WaitingQuestion) => boolean {
  if (AUTO_CHOICE.kind === 'refused') throw new Error(AUTO_CHOICE.reason);
  const { policy } = AUTO_CHOICE;
  return (question) => {
    const request = { kind: REQUEST_KIND.question, subkind: question.kind, text: question.text, tags: [] };
    return policy.answerer(request, { step: 'analyst', stepIndex: 0, place: { waitFor }, humanRound: false }).kind === 'human';
  };
}

type Waiting<T> = { resolve: (value: T) => void; signal: AbortSignal };

class HeldTerminal implements OwnerTerminal {
  readonly present: boolean;
  readonly questionMinutes: number | undefined;
  readonly shown: string[] = [];
  readonly questions: Waiting<ChosenAnswer>[] = [];
  readonly permissions: Waiting<PermissionAnswer>[] = [];
  readonly wordPrompts: Waiting<string>[] = [];
  closed = false;

  constructor(present = true, questionMinutes?: number) {
    this.present = present;
    this.questionMinutes = questionMinutes;
  }

  words(owner: string, signal: AbortSignal): Promise<string> {
    this.shown.push(`words ${owner}`);
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      this.wordPrompts.push({ resolve, signal });
    });
  }

  close(): void {
    this.closed = true;
  }

  choose(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    this.shown.push(`question ${question.id}`);
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      this.questions.push({ resolve, signal });
    });
  }

  allowOrDeny(permission: ShownPermission, _minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    this.shown.push(`permission ${permission.inputHash}`);
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      this.permissions.push({ resolve, signal });
    });
  }
}

const CLARIFY = [
  'Round 1.',
  '',
  '#### Q1 — Which date format?',
  '',
  '- **A. ISO 8601 (recommended)**.',
  '- **B. The local format**.',
  '',
  '**Answer:** —',
  '',
  '#### Q2 — Where does it print?',
  '',
  '**Answer:** —',
].join('\n');

function clarifyRecord(start = CLARIFY) {
  const state = { clarify: start, log: [] as string[], decisions: [] as string[] };
  const record: ClarifyRecord = {
    clarify: async () => state.clarify,
    setClarify: async (_actor, body) => {
      state.clarify = body;
    },
    noteLog: async (_actor, line) => {
      state.log.push(line);
    },
    addDecision: async (line) => {
      state.decisions.push(line);
    },
  };
  return { state, record };
}

function suspenderInto(log: string[]): RunSuspender & { seen: Suspension[] } {
  const seen: Suspension[] = [];
  return {
    seen,
    async suspend(_actor, suspension) {
      if (seen.length > 0) return;
      seen.push(suspension);
      log.push(suspendLine(suspension));
    },
  };
}

const PERMISSION = (hash: string): ShownPermission => ({
  tool: 'Bash',
  inputText: `git tag ${hash}`,
  inputHash: hash,
  title: `Claude wants to run git tag ${hash}`,
});

const QUESTIONS = [
  { id: 'Q1', options: [{ key: 'B', label: 'local' }, { key: 'A', label: 'ISO 8601' }], recommended: 'A', kind: 'naming' },
  { id: 'Q2', options: [{ key: 'A', label: 'stdout' }, { key: 'B', label: 'a file' }], recommended: 'A', kind: 'design' },
];

describe('prompt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('words: the line terminal asks for words after an interrupt, and Enter alone lets the actor go on', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let printed = '';
    output.on('data', (chunk) => {
      printed += String(chunk);
    });
    const lines = new LineTerminal(input, output, new SecretRedactor());
    const words = lines.words('analyst', new AbortController().signal);
    input.write('check the cache\n');
    expect(await words).toBe('check the cache');
    const none = lines.words('analyst', new AbortController().signal);
    input.write('\n');
    expect(await none).toBe('');
    expect(printed).toContain('You interrupted analyst. Type your words for analyst, or press Enter to let it go on.\nanalyst> ');
    lines.close();
  });

  it('words: the words prompt waits as long as a question, and a timeout lets the actor go on with no words while the run goes on', async () => {
    const terminal = new HeldTerminal(true, 30);
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const asked = queue.askWords({ owner: 'analyst', sessionId: 's-1' });
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(terminal.wordPrompts[0]?.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await asked).toEqual({ kind: 'words', words: '' });
    expect(terminal.wordPrompts[0]?.signal.aborted).toBe(true);
    expect(queue.suspension()).toBeUndefined();
    const next = queue.askPermission({ owner: 'developer', sessionId: 's-2' }, PERMISSION('abc'));
    await vi.advanceTimersByTimeAsync(0);
    terminal.permissions[0]?.resolve('allow');
    expect(await next).toEqual({ kind: 'allow' });
  });

  it("withdraw: an interrupt withdraws the owner's shown permission and queued question, closes the shown one, and leaves the question open in the note", async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const { state, record } = clarifyRecord();
    const permission = queue.askPermission({ owner: 'analyst', sessionId: 's-1' }, PERMISSION('abc'));
    const other = queue.askPermission({ owner: 'developer', sessionId: 's-2' }, PERMISSION('def'));
    const question = askOwner({
      record,
      queue,
      suspender: suspenderInto(state.log),
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: QUESTIONS,
      waits: () => true,
      today: '2026-12-07',
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.withdraw('analyst')).toBe(2);
    expect(permissionReply(await permission, { command: 'git tag abc' })).toEqual({ behavior: 'deny', message: 'the owner interrupted' });
    expect(await question).toEqual({ kind: 'withdrawn', ids: ['Q1', 'Q2'], reply: QUESTION_WITHDRAWN });
    expect(terminal.permissions[0]?.signal.aborted).toBe(true);
    expect(state.clarify).toBe(CLARIFY);
    expect(state.log).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(terminal.shown).toEqual(['permission abc', 'permission def']);
    terminal.permissions[1]?.resolve('deny');
    expect(await other).toEqual({ kind: 'deny' });
    expect(queue.pending()).toEqual([]);
  });

  it('stop: owner-words', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const asked = queue.askWords({ owner: 'analyst', sessionId: 's-1' });
    await vi.advanceTimersByTimeAsync(0);
    const written: string[] = [];
    await hangupHandler({
      queue,
      endChildren: async () => {},
      writeSuspend: async (suspension) => {
        written.push(`${suspension.stop} ${suspension.head.owner} ${suspension.head.sessionId}`);
      },
      writeInterrupted: async () => {
        written.push('interrupted');
      },
      exit: () => {},
    })('SIGHUP');
    expect(await asked).toEqual({ kind: 'away', reason: 'hangup' });
    expect(written).toEqual(['owner-words analyst s-1']);
    expect(suspendLine({ stop: 'owner-words', detail: OWNER_WORDS_DETAIL })).toBe("run suspended: owner-words: interrupted, waiting for the owner's words");
  });

  it('prompt: the limit starts when the prompt shows', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const question = queue.askQuestions({ owner: 'analyst', sessionId: 's-1' }, [
      { id: 'Q1', text: 'Q1?', options: [], recommended: 'A' },
    ]);
    const permission = queue.askPermission({ owner: 'developer', sessionId: 's-2' }, PERMISSION('aaa'));
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(terminal.shown).toEqual(['question Q1']);
    terminal.questions[0]?.resolve({ id: 'Q1', key: 'A', words: 'ISO' });
    expect(await question).toEqual({ kind: 'answered', answers: [{ id: 'Q1', key: 'A', words: 'ISO' }] });
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(terminal.shown).toEqual(['question Q1', 'permission aaa']);
    expect(queue.suspension()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await permission).toEqual({ kind: 'away', reason: 'timeout' });
    expect(queue.suspension()?.stop).toBe('permission-prompt');
  });

  it('prompt: a timeout suspends every queued prompt with its session', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 1 });
    const first = queue.askPermission({ owner: 'S1', sessionId: 's-1' }, PERMISSION('one'));
    const second = queue.askPermission({ owner: 'S2', sessionId: 's-2' }, PERMISSION('two'));
    const third = queue.askQuestions({ owner: 'developer', sessionId: 's-3' }, [
      { id: 'D1', text: 'D1?', options: [], recommended: 'A' },
    ]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await first).toEqual({ kind: 'away', reason: 'timeout' });
    expect(await second).toEqual({ kind: 'away', reason: 'timeout' });
    expect(await third).toEqual({ kind: 'away', reason: 'timeout' });
    const suspension = queue.suspension();
    expect(suspension?.stop).toBe('permission-prompt');
    expect([suspension?.head, ...(suspension?.queued ?? [])].map((prompt) => `${prompt?.owner} ${prompt?.sessionId}`)).toEqual([
      'S1 s-1',
      'S2 s-2',
      'developer s-3',
    ]);
    expect(terminal.shown).toEqual(['permission one']);
    expect(await queue.askPermission({ owner: 'S3', sessionId: 's-4' }, PERMISSION('four'))).toEqual({
      kind: 'away',
      reason: 'timeout',
    });
  });

  it('prompt: a hangup at a permission answers deny and suspends', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const input = { command: 'git tag zz-built' };
    const asked = queue.askPermission({ owner: 'developer', sessionId: 's-9' }, PERMISSION('abc'));
    await vi.advanceTimersByTimeAsync(0);
    const steps: string[] = [];
    const handler = hangupHandler({
      queue,
      endChildren: async () => {
        steps.push('children ended');
      },
      writeSuspend: async (suspension) => {
        steps.push(`suspend ${suspension.stop} ${suspension.head.sessionId}`);
      },
      writeInterrupted: async (signal: HangupSignal) => {
        steps.push(`interrupted ${signal}`);
      },
      exit: (code) => {
        steps.push(`exit ${code}`);
      },
    });
    await handler('SIGHUP');
    expect(permissionReply(await asked, input)).toEqual({
      behavior: 'deny',
      message: 'The owner is away. The run suspends; end your step.',
      interrupt: true,
    });
    expect(terminal.closed).toBe(true);
    expect(steps).toEqual(['children ended', 'suspend permission-prompt s-9', 'exit 1']);
  });

  it('prompt: a hangup at a question suspends at clarify', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const { state, record } = clarifyRecord();
    const suspender = suspenderInto(state.log);
    const asked = askOwner({
      record,
      queue,
      suspender,
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: QUESTIONS,
      waits: () => true,
      today: '2026-12-03',
    });
    await vi.advanceTimersByTimeAsync(0);
    const written: string[] = [];
    await hangupHandler({
      queue,
      endChildren: async () => {},
      writeSuspend: async (suspension) => {
        written.push(suspension.stop);
      },
      writeInterrupted: async () => {
        written.push('interrupted');
      },
      exit: () => {},
    })('SIGHUP');
    expect(await asked).toEqual({ kind: 'away', ids: ['Q1', 'Q2'], reply: OWNER_AWAY });
    expect(written).toEqual(['clarify']);
    expect(state.log).toEqual(['run suspended: clarify: Q1, Q2']);
    expect(state.clarify).toBe(CLARIFY);
  });

  it('prompt: a hangup with nothing pending writes run interrupted', async () => {
    const queue = new PromptQueue({ terminal: new HeldTerminal(), permissionMinutes: 10 });
    const written: string[] = [];
    await hangupHandler({
      queue,
      endChildren: async () => {
        written.push('children ended');
      },
      writeSuspend: async () => {
        written.push('suspend');
      },
      writeInterrupted: async (signal) => {
        written.push(`run interrupted: ${signal}`);
      },
      exit: () => {},
    })('SIGTERM');
    expect(written).toEqual(['children ended', 'run interrupted: SIGTERM']);
  });

  it('prompt: the answers land under each question, with clarify answered', async () => {
    const terminal = new HeldTerminal();
    const queue = new PromptQueue({ terminal, permissionMinutes: 10 });
    const { state, record } = clarifyRecord();
    const asked = askOwner({
      record,
      queue,
      suspender: suspenderInto(state.log),
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: QUESTIONS,
      waits: () => true,
      today: '2026-12-03',
    });
    await vi.advanceTimersByTimeAsync(0);
    terminal.questions[0]?.resolve({ id: 'Q1', key: 'A', words: 'ISO, as the "spec" says' });
    await vi.advanceTimersByTimeAsync(0);
    terminal.questions[1]?.resolve({ id: 'Q2', key: 'other', words: 'stdout and a log' });
    expect((await asked).kind).toBe('answered');
    expect(state.clarify).toContain(`**Answer:** A. "ISO, as the 'spec' says" (owner, 2026-12-03)`);
    expect(state.clarify).toContain('**Answer:** other. "stdout and a log" (owner, 2026-12-03)');
    expect(state.clarify).not.toContain('**Answer:** —');
    expect(state.log).toEqual(['clarify answered']);
  });

  it('prompt: with auto the recommended option is the assumed answer', async () => {
    const { state, record } = clarifyRecord();
    const result = await askOwner({
      record,
      queue: new PromptQueue({ terminal: new HeldTerminal(), permissionMinutes: 10 }),
      suspender: suspenderInto(state.log),
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: QUESTIONS,
      waits: autoWaits(),
      today: '2026-12-03',
    });
    expect(result).toMatchObject({ kind: 'answered' });
    expect(state.clarify).toContain('**Answer:** assumed — auto, 2026-12-03: A');
    expect(state.decisions).toEqual([
      'analyst Q1: A, assumed — auto, 2026-12-03',
      'analyst Q2: A, assumed — auto, 2026-12-03',
    ]);
    expect(state.log).toEqual(['clarify answered']);
  });

  it('prompt: a question ID with no open answer in Clarify is refused', async () => {
    const { state, record } = clarifyRecord();
    const result = await askOwner({
      record,
      queue: new PromptQueue({ terminal: new HeldTerminal(), permissionMinutes: 10 }),
      suspender: suspenderInto(state.log),
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: [{ id: 'Q7', options: [], recommended: 'A' }],
      waits: () => true,
      today: '2026-12-03',
    });
    expect(result.kind).toBe('refused');
    expect(state.log).toEqual([]);
  });

  it('stop: clarify', async () => {
    const { state, record } = clarifyRecord();
    const suspender = suspenderInto(state.log);
    const result = await askOwner({
      record,
      queue: new PromptQueue({ terminal: new HeldTerminal(false), permissionMinutes: 10 }),
      suspender,
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: QUESTIONS,
      waits: () => true,
      today: '2026-12-03',
    });
    expect(result).toEqual({ kind: 'away', ids: ['Q1', 'Q2'], reply: OWNER_AWAY });
    expect(suspender.seen).toEqual([{ stop: 'clarify', detail: 'Q1, Q2' }]);
    expect(state.log).toEqual(['run suspended: clarify: Q1, Q2']);
  });
});

function kindQuestions(texts: string[]): string {
  return texts.map((text, index) => `#### Q${index + 1} — ${text}\n\n**Answer:** —\n`).join('\n');
}

async function askedUnderAuto(texts: string[], kinds: (string | undefined)[], waitFor?: string[]) {
  const { state, record } = clarifyRecord(kindQuestions(texts));
  const suspender = suspenderInto(state.log);
  const result = await askOwner({
    record,
    queue: new PromptQueue({ terminal: new HeldTerminal(false), permissionMinutes: 10 }),
    suspender,
    asker: { owner: 'analyst', sessionId: 's-1' },
    actor: 'analyst',
    questions: kinds.map((kind, index) => ({ id: `Q${index + 1}`, options: [{ key: 'A', label: 'one' }], recommended: 'A', ...(kind === undefined ? {} : { kind }) })),
    waits: autoWaits(waitFor),
    today: '2026-12-06',
  });
  return { result, state };
}

describe('auto', () => {
  it('auto: kinds: the wait list, risk, a missing and an unknown kind wait, the rest get the recommended answer', async () => {
    const texts = ['Which part is in?', 'Which word?', 'Which budget?', 'Which accepted gap?', 'Which order?', 'Which mood?'];
    const { result, state } = await askedUnderAuto(texts, ['scope', 'naming', 'cost', 'risk', undefined, 'whim'], ['scope', 'design']);
    expect(result).toEqual({ kind: 'away', ids: ['Q1', 'Q4', 'Q5', 'Q6'], reply: OWNER_AWAY });
    expect(state.decisions).toEqual(['analyst Q2: A, assumed — auto, 2026-12-06', 'analyst Q3: A, assumed — auto, 2026-12-06']);
    expect(state.log).toEqual(['run suspended: clarify: Q1, Q4, Q5, Q6']);
  });

  it('auto: a mislabelled question waits when it names a Must not line, a secret, a push or a paid row', async () => {
    const texts = ['Does the name break Must not 50?', 'Which secret name?', 'May the run push the branch?', 'Is the paid row run now?', 'Which word for the list?', 'Does it break must not 51?'];
    const { result, state } = await askedUnderAuto(texts, ['naming', 'naming', 'naming', 'naming', 'naming', 'naming']);
    expect(result).toEqual({ kind: 'away', ids: ['Q1', 'Q2', 'Q3', 'Q4', 'Q6'], reply: OWNER_AWAY });
    expect(state.decisions).toEqual(['analyst Q5: A, assumed — auto, 2026-12-06']);
    expect(state.clarify).toContain('**Answer:** assumed — auto, 2026-12-06: A');
  });
});

describe('prompt terminal', () => {
  it('prompt: free text sanitised', async () => {
    expect(checkWords('one\ntwo\r\n  three')).toEqual({ kind: 'line', line: 'one two three' });
    expect(checkWords('a \\n b').kind).toBe('refused');
    expect(checkWords('tab \\t here').kind).toBe('refused');
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineTerminal(input, output, new SecretRedactor());
    const chosen = terminal.choose(
      {
        id: 'Q1',
        text: '#### Q1 — Which date format?',
        options: [
          { key: 'A', label: 'ISO 8601', description: 'sorts as text,\n  the same in every place' },
          { key: 'B', label: 'local' },
        ],
        recommended: 'A',
      },
      new AbortController().signal,
    );
    input.write('3\n');
    input.write('use \\n here\n');
    input.write('other\n');
    input.write('  the   local   one  \n');
    const answer = await chosen;
    expect(answer).toEqual({ id: 'Q1', key: 'other', words: 'the local one' });
    expect(shown).toContain('1. A: ISO 8601 (recommended)\n     sorts as text, the same in every place\n  2. B: local\n');
    expect(shown).toContain('3. other: type your words');
    expect(shown).toContain('A backslash before n or t');
    terminal.close();
  });

  it('prompt: Enter or the picked number again keeps the option', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineTerminal(input, output, new SecretRedactor());
    const question: ShownQuestion = {
      id: 'Q1',
      text: '#### Q1 — Which date format?',
      options: [
        { key: 'a', label: 'ISO 8601' },
        { key: 'b', label: 'local' },
      ],
      recommended: 'a',
    };
    const first = terminal.choose(question, new AbortController().signal);
    input.write('1\n');
    input.write('1\n');
    expect(await first).toEqual({ id: 'Q1', key: 'a', words: 'ISO 8601' });
    const second = terminal.choose(question, new AbortController().signal);
    input.write('b\n');
    input.write('a\n');
    expect(await second).toEqual({ id: 'Q1', key: 'b', words: 'local' });
    expect(shown).toContain('Enter keeps "ISO 8601", or add your words: ');
    terminal.close();
  });

  it('prompt: the allow or deny prompt shows the tool, the input and its hash', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineTerminal(input, output, new SecretRedactor());
    const answer = terminal.allowOrDeny(PERMISSION('abc123'), 10, new AbortController().signal);
    input.write('maybe\n');
    input.write('ALLOW\n');
    expect(await answer).toBe('allow');
    expect(shown).toContain('Bash: git tag abc123 (input abc123)');
    expect(shown).toContain('within 10 minutes');
    terminal.close();
  });
});

const ENGLISH_CLARIFY = [
  '#### Q1 — Which date format?',
  '',
  '- **A. ISO 8601 (recommended)**.',
  '',
  '**Answer:** —',
  '',
  '#### Q2 — Where does it print?',
  '',
  '**Answer:** —',
].join('\n');

const POLISH = { owner: 'pl', record: 'en', knowledge: 'en' } as const;

const POLISH_QUESTIONS = [
  {
    id: 'Q1',
    ownerText: 'Jaki format daty?',
    options: [
      { key: 'B', label: 'local', ownerLabel: 'lokalny' },
      { key: 'A', label: 'ISO 8601', ownerLabel: 'ISO 8601 po polsku', description: 'sorts as text', ownerDescription: 'sortuje się jak tekst' },
    ],
    recommended: 'A',
    kind: 'naming',
  },
  { id: 'Q2', ownerText: 'Gdzie to drukuje?', options: [{ key: 'A', label: 'stdout', ownerLabel: 'na ekran' }], recommended: 'A', kind: 'design' },
];

function ownerLanguageAsk(record: ClarifyRecord, terminal: OwnerTerminal, questions: AskedQuestion[] = POLISH_QUESTIONS, auto = false) {
  return askOwner({
    record,
    queue: new PromptQueue({ terminal, permissionMinutes: 10 }),
    suspender: { suspend: async () => {} },
    asker: { owner: 'analyst', sessionId: 's-1' },
    actor: 'analyst',
    questions,
    waits: auto ? autoWaits() : () => true,
    today: '2026-12-05',
    languages: POLISH,
  });
}

function recordingTerminal(shown: ShownQuestion[]): OwnerTerminal {
  return {
    present: true,
    choose: async (question) => {
      shown.push(question);
      return { id: question.id, key: 'A', words: 'ok' };
    },
    allowOrDeny: async () => 'deny',
    close: () => {},
  };
}

function lineTerminal() {
  const input = new PassThrough();
  const output = new PassThrough();
  const seen = { text: '' };
  output.on('data', (chunk) => {
    seen.text += String(chunk);
  });
  return { input, seen, terminal: new LineTerminal(input, output, new SecretRedactor()) };
}

describe('prompt owner language', () => {
  it.each([
    ['a question without ownerText', [{ ...POLISH_QUESTIONS[0], ownerText: undefined }], 'refused: Q1 has no ownerText. Give the question in Polish as ownerText. The note keeps the record language only.'],
    ['an option without ownerLabel', [{ ...POLISH_QUESTIONS[1], options: [{ key: 'A', label: 'stdout' }] }], 'refused: option A of Q2 has no ownerLabel. Give its label in Polish as ownerLabel.'],
    [
      'an option with a description but no ownerDescription',
      [{ ...POLISH_QUESTIONS[1], options: [{ key: 'A', label: 'stdout', ownerLabel: 'na ekran', description: 'the plain way' }] }],
      'refused: option A of Q2 has no ownerDescription. Give its description in Polish as ownerDescription.',
    ],
  ])('prompt: owner language: %s is refused while the languages differ, with auto too', async (_case, questions, reply) => {
    const { state, record } = clarifyRecord(ENGLISH_CLARIFY);
    const shown: ShownQuestion[] = [];
    const terminal = recordingTerminal(shown);
    expect(await ownerLanguageAsk(record, terminal, questions as AskedQuestion[])).toEqual({ kind: 'refused', reply });
    expect(await ownerLanguageAsk(record, terminal, questions as AskedQuestion[], true)).toEqual({ kind: 'refused', reply });
    expect(shown).toEqual([]);
    expect(state.log).toEqual([]);
    expect(state.clarify).toBe(ENGLISH_CLARIFY);
  });

  it('prompt: owner language: the line terminal shows the Polish text, labels and descriptions, and the note gets English only', async () => {
    const { state, record } = clarifyRecord(ENGLISH_CLARIFY);
    const { input, seen, terminal } = lineTerminal();
    const asked = ownerLanguageAsk(record, terminal, [POLISH_QUESTIONS[0] as AskedQuestion]);
    input.write('1\n');
    input.write('\n');
    expect(await asked).toEqual({ kind: 'answered', answers: [{ id: 'Q1', key: 'A', words: 'ISO 8601' }] });
    expect(seen.text).toContain('\nJaki format daty?\n');
    expect(seen.text).toContain('  1. A: ISO 8601 po polsku (recommended)\n     sortuje się jak tekst\n  2. B: lokalny\n');
    expect(seen.text).toContain('Enter keeps "ISO 8601 po polsku", or add your words: ');
    expect(seen.text).toContain('Q1 → A: ISO 8601 po polsku\n');
    expect(seen.text).not.toContain('Which date format');
    expect(state.clarify).toContain('**Answer:** A. "ISO 8601" (owner, 2026-12-05)');
    expect(state.clarify).not.toMatch(/Jaki|polsku|sortuje|lokalny/);
    terminal.close();
  });

  it('prompt: owner language: the shown question carries the owner fields, the same after a resume', async () => {
    const shown: ShownQuestion[] = [];
    const terminal = recordingTerminal(shown);
    const only = [POLISH_QUESTIONS[0] as AskedQuestion];
    expect((await ownerLanguageAsk(clarifyRecord(ENGLISH_CLARIFY).record, terminal, only)).kind).toBe('answered');
    expect((await ownerLanguageAsk(clarifyRecord(ENGLISH_CLARIFY).record, terminal, only)).kind).toBe('answered');
    expect(shown.map((question) => [question.ownerText, question.options.map((option) => option.ownerLabel)])).toEqual([
      ['Jaki format daty?', ['ISO 8601 po polsku', 'lokalny']],
      ['Jaki format daty?', ['ISO 8601 po polsku', 'lokalny']],
    ]);
  });

  it('prompt: owner language: with one language the plain fields show and the owner fields are dropped', async () => {
    const { record } = clarifyRecord();
    const shown: ShownQuestion[] = [];
    const result = await askOwner({
      record,
      queue: new PromptQueue({ terminal: recordingTerminal(shown), permissionMinutes: 10 }),
      suspender: { suspend: async () => {} },
      asker: { owner: 'analyst', sessionId: 's-1' },
      actor: 'analyst',
      questions: [POLISH_QUESTIONS[0] as AskedQuestion, QUESTIONS[1] as AskedQuestion],
      waits: () => true,
      today: '2026-12-05',
      languages: { owner: 'en', record: 'en', knowledge: 'en' },
    });
    expect(result.kind).toBe('answered');
    expect(shown[0]?.text).toContain('#### Q1 — Which date format?');
    expect(shown[0]?.ownerText).toBeUndefined();
    expect(shown[0]?.options).toEqual([
      { key: 'A', label: 'ISO 8601', description: 'sorts as text' },
      { key: 'B', label: 'local' },
    ]);
  });
});
