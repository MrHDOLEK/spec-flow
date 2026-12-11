import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentOperation } from '#engine/api';
import type { AgentRunner, HumanChannel, ProgressSink, RunnerAbilities, TurnHost, TurnRequest } from '#engine/io';
import { type AgentProfile, type AskHumanResult, type CallVerdict, ENDED, type LaunchLevel, type ProgressEvent, STARTED, type TranscriptEvent, type TurnEnd, turnStopOf } from '#engine/values';
import { type Clock, ManualClock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { ActorProcesses, LaunchLog, StallTimer } from '#adapters/coding-agent';
import { loadConfiguration } from '#adapters/settings-files';
import { deskTools, endRun, type OpenedRun } from '#processes/spec-flow/api';
import { OwnerDesk } from '#processes/spec-flow/operators';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import type { RunStore } from '#processes/spec-flow/storage';
import { DESK_CAP_REACHED, DESK_KEY, DESK_STOPPED, deskFailedText, LOG_WRITTEN, OWNER_TOLD, type RunSnapshot, TOLD_WAITING, toldOneReply } from '#processes/spec-flow/values';
import { type LocalRunControl, type LocalRunDeps, localRunControl } from '#command-line/start-up';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const QUIET: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false };

const DESK_SESSION = 'desk-session';

type DeskAct = {
  readonly request: TurnRequest;
  readonly host: TurnHost;
  readonly signal: AbortSignal;
  call(name: string, args?: Record<string, unknown>): Promise<string>;
  stopped(): Promise<TurnEnd>;
};

type DeskScript = (act: DeskAct) => Promise<TurnEnd>;

function servedName(name: string): string {
  return `mcp__spec-run__${name}`;
}

class ScriptedDeskRunner implements AgentRunner {
  readonly abilities = QUIET;
  readonly requests: TurnRequest[] = [];
  operations: readonly AgentOperation[] = [];
  readonly #scripts: DeskScript[];

  constructor(scripts: DeskScript[]) {
    this.#scripts = scripts;
  }

  async start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
    this.requests.push(request);
    const script = this.#scripts.shift() ?? (async () => ended(''));
    return script({
      request,
      host,
      signal,
      call: async (name, args = {}) => {
        const verdict = await host.decideCall({ kind: 'agent-tool', name: servedName(name), moment: 'before-call', input: args });
        if (verdict.kind !== 'pass') return `not passed: ${verdict.kind}`;
        const operation = this.operations.find((served) => served.name === name);
        if (operation === undefined) throw new Error(`no desk operation ${name}`);
        return operation.call(args);
      },
      stopped: () => stoppedEnd(signal),
    });
  }
}

function ended(text: string): TurnEnd {
  return { kind: 'ended', session: DESK_SESSION, text };
}

function stoppedEnd(signal: AbortSignal): Promise<TurnEnd> {
  return new Promise((resolve) => {
    const end = () => {
      const stop = turnStopOf(signal);
      resolve(stop.kind === 'interrupt' ? { kind: 'interrupted', session: DESK_SESSION } : { kind: 'aborted', session: DESK_SESSION, by: stop.by });
    };
    if (signal.aborted) end();
    else signal.addEventListener('abort', end, { once: true });
  });
}

function deskProfile(): AgentProfile {
  return {
    name: DESK_KEY,
    runner: 'claude-code',
    account: 'default',
    prompt: { brief: DESK_KEY, references: [] },
    tools: [],
    allow: [],
    deny: [],
    ask: [],
    sandbox: { kind: 'local', kindFrom: 'machine', machineKind: 'local', write: [], read: [], denyRead: [], denyWrite: [], domains: [] },
    browser: { hosts: [] },
    toolServers: [],
    plugins: [],
    skills: [],
    environment: [],
    credentials: {},
  };
}

class SeenChannel implements HumanChannel {
  readonly present = true;
  readonly printed: string[] = [];
  readonly transcribed: TranscriptEvent[] = [];
  readonly signs: string[] = [];
  idle: ((line: string) => void) | undefined;

  async choose(question: { id: string }) {
    return { id: question.id, key: 'A', words: '' };
  }

  async allowOrDeny() {
    return 'deny' as const;
  }

  close(): void {}

  listen(idle: (line: string) => void): void {
    this.idle = idle;
  }

  print(line: string): void {
    this.printed.push(line);
  }

  transcript(event: TranscriptEvent): void {
    this.transcribed.push(event);
  }

  showSideTurn(busy: boolean): void {
    this.signs.push(`side ${busy ? 'busy' : 'idle'}`);
  }

  showDone(agentKey: string): void {
    this.signs.push(`done ${agentKey}`);
  }

  showPaneOpened(agentKey: string): void {
    this.signs.push(`pane ${agentKey}`);
  }

  showState(): void {
    this.signs.push('state');
  }
}

class SeenProgress implements ProgressSink {
  readonly events: ProgressEvent[] = [];
  event(progress: ProgressEvent): void {
    this.events.push(progress);
  }
  hold(): void {}
  release(): void {}
}

type DeskHarness = {
  control: LocalRunControl;
  record: FakeFlowRecord;
  channel: SeenChannel;
  progress: SeenProgress;
  desk: OwnerDesk;
  runner: ScriptedDeskRunner;
  store: RunStore;
  operations: readonly AgentOperation[];
};

type HarnessChoices = { scripts?: DeskScript[]; turnsPerRun?: number; stallMinutes?: number; launch?: LaunchLevel; clock?: Clock; extra?: Partial<LocalRunDeps> };

function deskHarness(choices: HarnessChoices = {}): DeskHarness {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-owner-desk-'));
  const record = fakeFlowRecord('ZZ-7');
  folders.push(folder, record.folder.folder);
  const channel = new SeenChannel();
  const progress = new SeenProgress();
  const store = memoryRunStore();
  const control = localRunControl(
    {
      record,
      store,
      terminal: channel,
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 15,
      today: () => '2026-12-10',
      ...standInRunDeps(folder),
      progress,
      ...(choices.clock ? { clock: choices.clock } : {}),
      ...choices.extra,
    },
    freshSnapshot('ZZ-7', false),
  );
  const runner = new ScriptedDeskRunner(choices.scripts ?? []);
  const desk = new OwnerDesk(control);
  const operations = deskTools(control, desk);
  runner.operations = operations;
  desk.seat({ runner, profile: deskProfile(), cwd: folder, launch: choices.launch ?? 'ask-each', stallMinutes: choices.stallMinutes ?? 3, turnsPerRun: choices.turnsPerRun ?? 50, release: async () => {} });
  control.seatDesk(desk);
  return { control, record, channel, progress, desk, runner, store, operations };
}

async function working(h: DeskHarness, owner: string, noteActor = owner, role = 'actor'): Promise<void> {
  await h.record.folder.openNote(noteActor);
  h.control.apply({ kind: 'entry-set', field: 'sessions', key: owner, entry: { role, noteActor, sessionId: '' } });
  const timer = new StallTimer(15, () => {}, new SecretRedactor());
  h.control.machine.stallTimers.set(owner, timer);
}

async function toldLines(record: FakeFlowRecord, note: string): Promise<string[]> {
  const text = (await record.noteText(note)) ?? '';
  return text
    .split('\n')
    .filter((line) => line.includes(OWNER_TOLD))
    .map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''));
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!(await done())) {
    if (Date.now() > deadline) expect(await done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function quiet(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((next) => setImmediate(next));
}

function openedRun(h: DeskHarness): OpenedRun<LocalRunControl['machine'], unknown> {
  return {
    request: { kind: 'start', specId: 'ZZ-7' },
    hostKey: undefined,
    control: h.control,
    release: async () => {},
    hungUp: async () => {},
    ended: () => {},
  } as unknown as OpenedRun<LocalRunControl['machine'], unknown>;
}

const forwardTo =
  (target: string, after?: (act: DeskAct, reply: string) => Promise<TurnEnd>): DeskScript =>
  async (act) => {
    const reply = await act.call('forward', { target });
    return after ? after(act, reply) : ended('');
  };

describe('desk turn', () => {
  it("desk turn: forward('researcher') writes the owner's whole line into the researcher's note", async () => {
    const h = deskHarness({ scripts: [forwardTo('researcher')] });
    await working(h, 'researcher');

    const outcome = await h.desk.take('researcher: also read ADR_0003');

    expect({ outcome, told: await toldLines(h.record, 'researcher') }).toEqual({ outcome: 'answered', told: [`${OWNER_TOLD}researcher: also read ADR_0003`] });
  });

  it('desk turn: forward refuses a target that names no one at work or holds a space, and writes nothing', async () => {
    const replies: string[] = [];
    const tryTarget = (target: string): DeskScript => forwardTo(target, async (_act, reply) => {
      replies.push(reply);
      return ended('');
    });
    const h = deskHarness({ scripts: [async (act) => (await tryTarget('dev')(act), tryTarget('developer please')(act))] });
    await working(h, 'developer');

    await h.desk.take('the developer should rest');

    expect({ refused: replies.map((reply) => reply.startsWith('refused:')), told: await toldLines(h.record, 'developer') }).toEqual({ refused: [true, true], told: [] });
  });

  it('desk turn: a second forward in one turn refuses', async () => {
    const replies: string[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          replies.push(await act.call('forward', { target: 'developer' }));
          replies.push(await act.call('forward', { target: 'developer' }));
          return ended('');
        },
      ],
    });
    await working(h, 'developer');

    await h.desk.take('use the cache');

    expect({ second: replies[1]?.startsWith('refused:'), told: await toldLines(h.record, 'developer') }).toEqual({ second: true, told: [`${OWNER_TOLD}use the cache`] });
  });

  it('desk turn: the request takes the launch level of the seated desk', async () => {
    const h = deskHarness({ launch: 'judged', scripts: [async () => ended('read')] });

    await h.desk.take('how far is the run?');

    expect(h.runner.requests.map((request) => request.launch)).toEqual(['judged']);
  });

  it('desk turn: a turn that fails after a forward runs no fallback', async () => {
    const h = deskHarness({ scripts: [forwardTo('developer', async () => ({ kind: 'failed', session: DESK_SESSION, reason: 'broke' }))] });
    await working(h, 'developer');

    const outcome = await h.desk.take('use the cache');

    expect({ outcome, told: await toldLines(h.record, 'developer') }).toEqual({ outcome: 'answered', told: [`${OWNER_TOLD}use the cache`] });
  });

  it('desk turn: a turn that fails before a forward runs the fallback once', async () => {
    const h = deskHarness({ scripts: [async () => ({ kind: 'failed', session: DESK_SESSION, reason: 'broke' })] });
    await working(h, 'developer');

    h.channel.idle?.('use the cache');
    await until(() => h.channel.printed.length > 0);

    expect({ printed: h.channel.printed, told: await toldLines(h.record, 'developer') }).toEqual({ printed: [deskFailedText('broke'), toldOneReply('developer')], told: [`${OWNER_TOLD}use the cache`] });
  });

  it('desk turn: the reason of a failed turn shows once, through the redactor', async () => {
    const secret = 'sk-ant-zz7secretreason';
    const failed: DeskScript = async () => ({ kind: 'failed', session: DESK_SESSION, reason: `login expired for ${secret}` });
    const thrown: DeskScript = async () => {
      throw new Error('the desk program left');
    };
    const h = deskHarness({ scripts: [failed, failed, thrown] });
    await working(h, 'developer');
    h.control.redactor.remember('ZZ7_KEY', secret);

    for (const line of ['first', 'second', 'third']) h.channel.idle?.(line);
    await until(async () => (await toldLines(h.record, 'developer')).length === 3);

    const reasons = h.channel.printed.filter((line) => line.startsWith(deskFailedText('')));
    expect({ reasons: reasons.length, named: reasons.map((line) => line.includes('login expired') || line.includes('the desk program left')), hidden: reasons.every((line) => !line.includes(secret)) }).toEqual({
      reasons: 2,
      named: [true, true],
      hidden: true,
    });
  });

  it("desk turn: forward('developer') while S1 and S2 work tells both slices the whole line", async () => {
    const h = deskHarness({ scripts: [forwardTo('developer')] });
    h.control.apply({ kind: 'fields-set', fields: { actor: 'developer' } });
    await working(h, 'S1', 'developer', 'slice');
    await working(h, 'S2', 'developer', 'slice');

    await h.desk.take('use the shared fixture');

    expect(await toldLines(h.record, 'developer')).toEqual([`${OWNER_TOLD}@S1 use the shared fixture`, `${OWNER_TOLD}@S2 use the shared fixture`]);
  });

  it('desk turn: the host refuses a tool that is not the desk\'s, under ask, auto and boundary', async () => {
    const verdicts: string[] = [];
    const judged: DeskScript = async (act) => {
      for (const call of [
        { kind: 'shell', name: 'Bash' },
        { kind: 'write', name: 'Write' },
        { kind: 'agent-tool', name: servedName('note_log') },
        { kind: 'agent-tool', name: servedName('reply') },
      ] as const) {
        const verdict: CallVerdict = await act.host.decideCall({ ...call, moment: 'before-call', input: {} });
        verdicts.push(`${act.request.step} ${call.name} ${verdict.kind}`);
      }
      return ended('ok');
    };
    const h = deskHarness({ scripts: [judged, judged, judged], extra: { permissions: { start: 'ask', highest: 'boundary' } } });
    const modes: string[] = [];

    for (let turn = 0; turn < 3; turn += 1) {
      modes.push(h.control.permissionMode());
      await h.desk.take(`line ${turn}`);
      h.control.switchMode();
    }

    expect({ modes, passed: verdicts.filter((verdict) => verdict.endsWith('pass')).length, refused: verdicts.filter((verdict) => verdict.endsWith('refuse')).length }).toEqual({
      modes: ['ask', 'auto', 'boundary'],
      passed: 3,
      refused: 9,
    });
  });

  it('desk turn: the host refuses a desk operation name served by another server', async () => {
    const verdicts: string[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          for (const name of ['mcp__other__status', 'status', servedName('status')]) verdicts.push((await act.host.decideCall({ kind: 'agent-tool', name, moment: 'before-call', input: {} })).kind);
          return ended('ok');
        },
      ],
    });

    await h.desk.take('how far is the run?');

    expect(verdicts).toEqual(['refuse', 'refuse', 'pass']);
  });

  it('desk turn: askHuman returns refused', async () => {
    const answers: AskHumanResult[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          answers.push(await act.host.askHuman([{ id: 'Q1', options: [], recommended: '' }]));
          return ended('ok');
        },
      ],
    });

    await h.desk.take('ask me something');

    expect(answers.map((answer) => answer.kind)).toEqual(['refused']);
  });

  it('desk turn: a stall ends the desk turn with the fallback, and the run goes on', async () => {
    const clock = new ManualClock();
    const h = deskHarness({ clock, stallMinutes: 3, scripts: [(act) => act.stopped()] });
    await working(h, 'developer');

    const outcome = h.desk.take('are you there?');
    await quiet();
    await clock.advance(3 * 60_000);

    expect({ outcome: await outcome, status: h.control.snapshot.status }).toEqual({ outcome: 'fallback', status: 'running' });
  });

  it('desk turn: over the turn cap, a line takes the no-desk rule and the view prints one notice', async () => {
    const h = deskHarness({ turnsPerRun: 1, scripts: [async () => ended('first answer')] });
    await working(h, 'developer');

    h.channel.idle?.('first');
    h.channel.idle?.('second');
    h.channel.idle?.('third');
    await until(async () => (await toldLines(h.record, 'developer')).length === 2);

    expect({ notices: h.channel.printed.filter((line) => line === DESK_CAP_REACHED).length, told: await toldLines(h.record, 'developer') }).toEqual({
      notices: 1,
      told: [`${OWNER_TOLD}second`, `${OWNER_TOLD}third`],
    });
  });

  it('desk turn: a hang-up aborts an open desk turn', async () => {
    const ends: TurnEnd[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          const end = await act.stopped();
          ends.push(end);
          return end;
        },
      ],
    });

    const outcome = h.desk.take('wait for me');
    await until(() => h.runner.requests.length === 1);
    await h.control.hangUpChildren();

    expect({ outcome: await outcome, ends }).toEqual({ outcome: 'stopped', ends: [{ kind: 'aborted', session: DESK_SESSION, by: 'hang-up' }] });
  });

  it('desk turn: a suspend aborts an open desk turn', async () => {
    const h = deskHarness({ scripts: [(act) => act.stopped()] });
    await h.record.folder.openNote('analyst');

    const outcome = h.desk.take('wait for me');
    await until(() => h.runner.requests.length === 1);
    await h.control.suspend('analyst', { stop: 'blocks', detail: 'held' });

    expect(await outcome).toBe('stopped');
  });

  it('desk turn: the desk refuses a new turn while the run hangs up', async () => {
    const h = deskHarness({ scripts: [async () => ended('late')] });

    await h.control.hangUpChildren();
    const outcome = await h.desk.take('one more line');

    expect({ outcome, started: h.runner.requests.length }).toEqual({ outcome: 'stopped', started: 0 });
  });

  it('desk turn: endRun stops the desk before the final row save', async () => {
    const trail: string[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          const end = await act.stopped();
          trail.push('desk ended');
          return end;
        },
      ],
    });
    const save = h.store.save.bind(h.store);
    h.store.save = async (row: RunSnapshot) => {
      trail.push('saved');
      await save(row);
    };

    h.channel.idle?.('wait for me');
    await until(() => h.runner.requests.length === 1);
    await endRun(openedRun(h), { status: 'success' });

    expect(trail[0]).toBe('desk ended');
  });

  it('desk turn: the desk stays out of working() and the run row', async () => {
    const h = deskHarness({ scripts: [(act) => act.stopped()] });

    const outcome = h.desk.take('wait for me');
    await until(() => h.runner.requests.length === 1);
    const seen = { working: h.control.working(), sessions: Object.keys(h.control.snapshot.sessions) };
    h.desk.stop();
    await outcome;

    expect(seen).toEqual({ working: [], sessions: [] });
  });

  it('desk turn: with only the desk busy, Esc stops the desk turn and runs no fallback', async () => {
    const h = deskHarness({ scripts: [(act) => act.stopped()] });
    await working(h, 'developer');

    const outcome = h.desk.take('wait for me');
    await until(() => h.runner.requests.length === 1);
    const reply = h.control.interrupt(DESK_KEY);

    expect({ reply, outcome: await outcome, told: await toldLines(h.record, 'developer') }).toEqual({ reply: DESK_STOPPED, outcome: 'stopped', told: [] });
  });

  it('desk turn: a desk turn writes no progress line, opens no pane and changes no state sign', async () => {
    const h = deskHarness({ scripts: [async (act) => (await act.call('reply', { text: 'all fine' }), ended(''))] });
    const signsBefore = h.channel.signs.filter((sign) => sign === 'state').length;

    await h.desk.take('how is it going?');

    expect({ progress: h.progress.events, states: h.channel.signs.filter((sign) => sign === 'state').length - signsBefore, panes: h.channel.signs.filter((sign) => sign.startsWith('pane')) }).toEqual({
      progress: [],
      states: 0,
      panes: [],
    });
  });

  it('desk turn: the request holds the last 3 exchanges', async () => {
    const answer = (text: string): DeskScript => async (act) => (await act.call('reply', { text }), ended(''));
    const h = deskHarness({ scripts: [answer('uno'), answer('dos'), answer('tres'), answer('cuatro'), answer('cinco')] });

    for (const line of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) await h.desk.take(line);
    const prompt = h.runner.requests.at(-1)?.prompt ?? '';

    expect(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'uno', 'dos', 'tres', 'cuatro'].map((word) => prompt.includes(word))).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);
  });

  it('desk turn: a turn that ends with text and no reply shows the text as the reply', async () => {
    const h = deskHarness({ scripts: [async () => ended('the analyst works on its note')] });

    const outcome = await h.desk.take('what happens?');

    expect({ outcome, shown: h.channel.transcribed }).toEqual({ outcome: 'answered', shown: [{ kind: 'text', agentKey: DESK_KEY, text: 'the analyst works on its note' }] });
  });

  it('desk turn: an empty end text takes the fallback', async () => {
    const h = deskHarness({ scripts: [async () => ended('  ')] });

    expect(await h.desk.take('what happens?')).toBe('fallback');
  });

  it('desk turn: reply shows the text under the desk key through the redactor, with the side turn busy while it runs', async () => {
    const secret = 'sk-ant-zz7secretvalue';
    const signsAtReply: string[] = [];
    const h = deskHarness({
      scripts: [
        async (act) => {
          signsAtReply.push(...h.channel.signs.filter((sign) => sign.startsWith('side')));
          await act.call('reply', { text: `the key ${secret} is set` });
          return ended('');
        },
      ],
    });
    h.control.redactor.remember('ZZ7_KEY', secret);

    await h.desk.take('is the key set?');

    expect({ atReply: signsAtReply, after: h.channel.signs.filter((sign) => sign.startsWith('side')), shown: h.channel.transcribed.map((event) => event.kind === 'text' && !event.text.includes(secret) && event.agentKey) }).toEqual({
      atReply: ['side busy'],
      after: ['side busy', 'side idle'],
      shown: [DESK_KEY],
    });
  });

  it('desk turn: a finished agent shows its done sign on the channel', () => {
    const h = deskHarness();

    h.control.signs.finished('analyst');

    expect(h.channel.signs.filter((sign) => sign.startsWith('done'))).toEqual(['done analyst']);
  });

  it('desk turn: an opened pane shows on the channel with a notice that names spec-run watch', async () => {
    const h = deskHarness();
    await h.record.folder.openNote('analyst');
    h.control.apply({ kind: 'entry-set', field: 'sessions', key: 'analyst', entry: { role: 'actor', noteActor: 'analyst', sessionId: '' } });
    h.control.machine.stepShown = async () => true;

    h.control.sessionStarted('analyst', 's-1');
    await h.control.settled();

    expect(h.channel.signs.filter((sign) => sign.startsWith('pane'))).toEqual(['pane analyst']);
    expect(h.channel.printed).toContain('analyst works in its own pane. Read it here with spec-run watch ZZ-7 --actor analyst');
  });
});

describe('run events', () => {
  function progressLine(h: DeskHarness, owner: string, what: string): void {
    h.control.streamed(owner, what);
  }

  it('run events: the tail keeps started, ended, told and log lines', () => {
    const h = deskHarness();

    for (const what of ['started: session s-1', 'tool: Read a.md', 'text: thinking', 'told, waiting: use the cache', 'log: work written', 'ended: cost $0.10']) progressLine(h, 'analyst', what);

    expect(h.control.recentLines().map((line) => line.replace(/^\S+ /, ''))).toEqual([
      'analyst: started: session s-1',
      'analyst: told, waiting: use the cache',
      'analyst: log: work written',
      'analyst: ended: cost $0.10',
    ]);
  });

  it('run events: the tail keeps the start, told, log and end lines that the run writes itself', async () => {
    const h = deskHarness();
    await working(h, 'developer');

    h.control.sessionStarted('developer', 's-1');
    await h.control.tell('developer', 'use the cache');
    h.control.wrote('developer', 'work written');
    h.control.sessionClosed('developer');
    await h.control.settled();

    const kept = h.control.recentLines();
    expect([STARTED, TOLD_WAITING, LOG_WRITTEN, ENDED].map((kind) => kept.some((line) => line.includes(`developer: ${kind}`)))).toEqual([true, true, true, true]);
  });

  it('run events: the tail drops context lines', () => {
    const h = deskHarness();

    progressLine(h, 'analyst', 'context: 120000 of 200000 tokens');

    expect(h.control.recentLines()).toEqual([]);
  });

  it('run events: the tail keeps at most 200 lines and 64 KiB', () => {
    const h = deskHarness();

    for (let line = 0; line < 250; line += 1) progressLine(h, 'analyst', `log: line ${line}`);
    const counted = h.control.recentLines().length;
    for (let line = 0; line < 100; line += 1) progressLine(h, 'analyst', `log: ${'x'.repeat(1024)}`);
    const sized = h.control.recentLines().reduce((sum, line) => sum + line.length + 1, 0);

    expect({ counted, sized: sized <= 64 * 1024 }).toEqual({ counted: 200, sized: true });
  });

  it('run events: run_events reads the tail through the redactor', async () => {
    const secret = 'sk-ant-zz7secrettail';
    const h = deskHarness();
    progressLine(h, 'analyst', `log: the key ${secret} came in`);
    h.control.redactor.remember('ZZ7_KEY', secret);
    const operation = h.operations.find((served) => served.name === 'run_events');

    const events = (await operation?.call({})) ?? '';

    expect({ hidden: !events.includes(secret), kept: events.includes('came in') }).toEqual({ hidden: true, kept: true });
  });
});

describe('desk settings', () => {
  function settingsHome(userFile?: string): string {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-desk-settings-'));
    folders.push(home);
    if (userFile !== undefined) {
      mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
      writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), userFile);
    }
    return home;
  }

  it('desk settings: the defaults turn the desk on with claude-code and claude-opus-5-5', () => {
    const home = settingsHome();

    const { configuration } = loadConfiguration({ home, cwd: home, env: {} });

    expect(configuration.desk).toEqual({ on: true, runner: 'claude-code', account: 'default', model: 'claude-opus-5-5', effort: 'medium', stallMinutes: 3, turnsPerRun: 50 });
  });

  it('desk settings: desk.on false in the user file turns the desk off and keeps the other defaults', () => {
    const home = settingsHome('desk:\n  on: false\n');

    const { configuration } = loadConfiguration({ home, cwd: home, env: {} });

    expect({ on: configuration.desk.on, runner: configuration.desk.runner, turnsPerRun: configuration.desk.turnsPerRun }).toEqual({ on: false, runner: 'claude-code', turnsPerRun: 50 });
  });
});
