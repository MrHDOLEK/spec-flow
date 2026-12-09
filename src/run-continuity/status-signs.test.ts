import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChosenAnswer, EngineResult, PermissionAnswer, ProgramState, ShownPermission, ShownQuestion, ViewEvent } from '#engine/values';
import type { HumanChannel } from '#engine/io';
import { ExecutionScope } from '#engine/runtime';
import { ManualClock, type Clock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { ActorProcesses, LaunchLog } from '#adapters/coding-agent';
import { endRun, INTERRUPTED, type OpenedRun } from '#processes/spec-flow/api';
import { SpecRunEngine, StatusSigns } from '#processes/spec-flow/operators';
import { programStateOf } from '#processes/spec-flow/rules';
import { BODY_WRITTEN, type QueuedPrompt, type RunSnapshot } from '#processes/spec-flow/values';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import type { RunStore } from '#processes/spec-flow/storage';
import { LineChannel, ViewChannel } from '#bridges/terminal-view';
import { type LocalRunControl, type LocalRunEngine, localRunControl, type LaunchStep, runTerminal } from '#command-line/start-up';
import { RemoteOwnerTerminal } from '#command-line/run-server-routes';
import { ended, ScriptedTerminal, scriptedLaunch, type Script } from './actor-script.fixture.ts';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { launchedRunners } from './launched-runners.fixture.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

class SignsTerminal extends ScriptedTerminal {
  readonly states: ProgramState[] = [];
  readonly trail: string[] = [];

  showState(state: ProgramState): void {
    this.states.push(state);
    this.trail.push(`${state.state} ${state.text}`);
  }

  override async choose(question: ShownQuestion): Promise<ChosenAnswer> {
    this.trail.push(`asked ${question.id}`);
    return super.choose(question);
  }

  override close(): void {
    this.trail.push('closed');
  }
}

class HeldPermissionTerminal implements HumanChannel {
  readonly present = true;
  readonly states: ProgramState[] = [];
  readonly asked: ShownPermission[] = [];

  showState(state: ProgramState): void {
    this.states.push(state);
  }

  choose(question: ShownQuestion): Promise<ChosenAnswer> {
    return Promise.reject(new Error(`no scripted answer for ${question.text}`));
  }

  allowOrDeny(permission: ShownPermission, _minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    this.asked.push(permission);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  }

  close(): void {}
}

type Harness = { record: FakeFlowRecord; store: RunStore; control: LocalRunControl; engine: LocalRunEngine; launches: LaunchStep[] };

function harness(record: FakeFlowRecord, options: { terminal: HumanChannel; script?: Script; snapshot?: RunSnapshot; store?: RunStore; clock?: Clock }): Harness {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-signs-'));
  folders.push(folder);
  const store = options.store ?? memoryRunStore();
  const snapshot = options.snapshot ?? freshSnapshot(record.folder.spec.id, false);
  const control = localRunControl(
    {
      record,
      store,
      terminal: options.terminal,
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 30,
      today: () => '2026-12-09',
      ...standInRunDeps(folder),
      ...(options.clock ? { clock: options.clock } : {}),
    },
    new ExecutionScope(snapshot, (state) => store.save(state)),
  );
  const launches: LaunchStep[] = [];
  const engine = new SpecRunEngine({
    control,
    specText: async () => record.specText(),
    worktrees: { ensure: async (slice) => join(folder, `worktree-${slice}`), removeJoined: async (slices) => ({ removed: slices, kept: [] }) },
    runners: launchedRunners(scriptedLaunch(record, launches, options.script)),
  });
  return { record, store, control, engine, launches };
}

async function finishedNote(record: FakeFlowRecord, actor: string, entries = 1): Promise<void> {
  await record.openNote(actor, 'hard', actor);
  for (let entry = 0; entry < entries; entry += 1) {
    for (const line of ['work started', 'work written', 'critique settled', 'feedback written']) await record.noteLog(actor, line);
  }
}

async function latest(h: Harness): Promise<RunSnapshot> {
  return (await h.store.latest(h.record.folder.spec.id)) as RunSnapshot;
}

function openedRun(h: Harness): { run: OpenedRun<LocalRunControl['machine'], unknown>; endings: string[] } {
  const endings: string[] = [];
  const run = {
    request: { kind: 'start', specId: h.record.folder.spec.id },
    hostKey: undefined,
    control: h.control,
    engine: h.engine,
    release: async () => {
      endings.push('released');
    },
    hungUp: async () => {},
    ended: () => {
      endings.push('ended');
    },
  } as unknown as OpenedRun<LocalRunControl['machine'], unknown>;
  return { run, endings };
}

async function settles(work: Promise<unknown>): Promise<boolean> {
  let done = false;
  void work.then(() => {
    done = true;
  });
  for (let turn = 0; turn < 20; turn += 1) await new Promise((next) => setImmediate(next));
  return done;
}

const QUESTION = { id: 'A1', options: [{ key: 'keep', label: 'keep the store' }, { key: 'drop', label: 'drop the store' }], recommended: 'keep' };

const askingAnalyst: Script = async (act) => {
  if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
  await act.record.setSection('analyst', 'Clarify', '### A1 — keep the store?\n**Answer:** —');
  await act.log('work started');
  await act.ask([QUESTION]);
  await act.log('work written');
  return ended();
};

function permissionPrompt(owner: string, command: string): QueuedPrompt {
  return { owner, sessionId: `session-${owner}`, kind: 'permission', permission: { tool: 'Bash', inputText: command, inputHash: 'h1', title: 'Bash' } };
}

function questionPrompt(owner: string): QueuedPrompt {
  return { owner, sessionId: `session-${owner}`, kind: 'question', questions: [{ id: 'Q1', text: 'keep?', options: [], recommended: 'keep' }] };
}

function shownSigns(): { signs: StatusSigns; states: ProgramState[] } {
  const states: ProgramState[] = [];
  const signs = new StatusSigns({ specId: 'ZZ-1', show: (state) => states.push(state), ownerOf: (owner) => owner });
  return { signs, states };
}

describe('state signs', () => {
  it('state signs: the most urgent state wins', () => {
    const waiting = [permissionPrompt('developer', 'git push'), questionPrompt('analyst')];

    const all = programStateOf({ specId: 'ZZ-1', waiting, working: 1, finished: 'analyst' });
    const noPrompt = programStateOf({ specId: 'ZZ-1', waiting: [], working: 1, finished: 'analyst' });
    const neither = programStateOf({ specId: 'ZZ-1', waiting: [], working: 0, finished: 'analyst' });

    expect([all, noPrompt, neither]).toEqual([
      { state: 'blocked', kind: 'permission', text: 'ZZ-1 developer: Bash' },
      { state: 'working', text: 'ZZ-1 working' },
      { state: 'done', text: 'ZZ-1 analyst done' },
    ]);
  });

  it('state signs: a waiting slice keeps blocked while another ends', () => {
    const { signs, states } = shownSigns();
    const asked = permissionPrompt('S1', 'npm install');
    signs.launchStarted();
    signs.launchStarted();
    signs.waiting(asked);

    signs.launchEnded();
    signs.finished('S2');

    expect(states.at(-1)).toEqual({ state: 'blocked', kind: 'permission', text: 'ZZ-1 S1: Bash' });
  });

  it('state signs: the pane stays working between the launches of one step', () => {
    const { signs, states } = shownSigns();
    signs.launchStarted();

    signs.launchEnded();

    expect(states).toEqual([{ state: 'working', text: 'ZZ-1 working' }]);
  });

  it('state signs: each run result maps to its end state', () => {
    const results: EngineResult[] = [
      { status: 'success' },
      { status: 'continue' },
      { status: 'suspended', stop: 'permission-prompt', detail: 'Bash: git tag' },
      { status: 'failed', reason: 'the agent ended' },
      { status: 'refused', message: 'held by another run' },
    ];

    const states = results.map((end) => programStateOf({ specId: 'ZZ-1', waiting: [questionPrompt('analyst')], working: 1, finished: undefined, end }));

    expect(states).toEqual([
      { state: 'done', text: 'ZZ-1 done' },
      { state: 'done', text: 'ZZ-1 done' },
      { state: 'blocked', kind: 'question', text: 'ZZ-1 permission-prompt: Bash: git tag' },
      { state: 'error', text: 'ZZ-1 failed: the agent ended' },
      undefined,
    ]);
  });

  it('state signs: a question reports blocked question', async () => {
    const terminal = new SignsTerminal([{ key: 'keep', words: 'keep it' }]);
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, script: askingAnalyst });
    await h.engine.baseline();

    await h.engine.runUntil('analyst');

    const asked = terminal.trail.indexOf('asked A1');
    expect(terminal.trail[asked - 1]).toBe('blocked ZZ-1 analyst: 1 question');
    expect(terminal.trail[asked + 1]).toBe('working ZZ-1 working');
    expect(terminal.states).toContainEqual({ state: 'blocked', kind: 'question', text: 'ZZ-1 analyst: 1 question' });
  });

  it('state signs: a permission prompt reports blocked permission', async () => {
    const terminal = new SignsTerminal();
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'developer' || act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
      await act.permission('Bash', { command: 'git tag zz-signs' });
      return undefined;
    };
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    for (const actor of ['analyst', 'researcher', 'architect']) await finishedNote(record, actor);
    const h = harness(record, { terminal, script });
    await h.engine.baseline();

    await h.engine.runUntil('developer');

    const blocked = terminal.states.filter((state) => state.state === 'blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ kind: 'permission' });
    expect(blocked[0]?.text).toBe('ZZ-1 developer: Bash');
  });

  it('state signs: the final review, a loop limit and the agent count report blocked question', async () => {
    const gates = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'blocked' });
    for (const actor of ['analyst', 'researcher', 'developer', 'qa']) await finishedNote(gates, actor);
    await finishedNote(gates, 'architect', 3);
    const snapshot = freshSnapshot('ZZ-1', false);
    Object.assign(snapshot, { status: 'suspended', stop: 'final-review', stopDetail: 'final review: waiting on the owner' });
    const reviewed = new SignsTerminal([{ key: 'architect', words: 'the store is wrong' }, { key: 'stop', words: '' }]);
    const review = harness(gates, { terminal: reviewed, snapshot });
    const slices = fakeFlowRecord('ZZ-2', { step: 'developer', status: 'doing', auto: 'true' });
    const planned = [1, 2, 3, 4, 5, 6].flatMap((index) => [`**S${index}, part ${index}**`, '', `- [ ] ${index}. build part ${index}`, '']);
    slices.writeSpecSection('Plan', ['**Delivers:** none · **Built by:** orchestrator over 6 agents (assumed — auto, 2026-12-09) · **Extra file:** none', '', ...planned].join('\n'));
    const first = harness(slices, { terminal: new ScriptedTerminal(), snapshot: freshSnapshot('ZZ-2', true) });
    await first.engine.baseline();
    await first.engine.runUntil('postmortem');
    const counted = new SignsTerminal([{ key: 'all', words: 'six' }]);
    const count = harness(slices, { terminal: counted, snapshot: freshSnapshot('ZZ-2', true) });

    await review.engine.baseline();
    await review.engine.resume(false);
    await count.engine.baseline();
    await count.engine.runUntil('developer');

    const askedStates = (terminal: SignsTerminal) => terminal.trail.flatMap((line, at) => (line.startsWith('asked ') ? [terminal.trail[at - 1]] : []));
    expect(reviewed.trail.filter((line) => line.startsWith('asked '))).toHaveLength(2);
    expect(counted.trail.filter((line) => line.startsWith('asked '))).toHaveLength(1);
    for (const shown of [...askedStates(reviewed), ...askedStates(counted)]) expect(shown).toMatch(/^blocked ZZ-[12] /);
    const blocked = [...reviewed.states, ...counted.states].filter((state) => state.state === 'blocked');
    expect(blocked.map((state) => state.kind)).toEqual(['question', 'question', 'question']);
  });

  it('state signs: a gate of the hand-on asks with no done before it', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) await finishedNote(record, actor);
    await record.noteLog('qa', BODY_WRITTEN);
    const terminal = new SignsTerminal([{ key: 'accept', words: 'yes' }]);
    const h = harness(record, { terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await h.engine.baseline();

    await h.engine.runUntil('qa');

    const asked = terminal.trail.findIndex((line) => line.startsWith('asked '));
    expect(asked).toBeGreaterThan(0);
    expect(terminal.trail[asked - 1]).toMatch(/^blocked ZZ-1 /);
    expect(terminal.trail.slice(0, asked).filter((line) => line.startsWith('done '))).toEqual([]);
    expect(terminal.trail.slice(asked)).toContain('done ZZ-1 qa done');
  });

  it("state signs: an actor's hand-on reports done", async () => {
    const terminal = new SignsTerminal();
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal });
    await h.engine.baseline();

    await h.engine.runUntil('researcher');

    const done = terminal.trail.indexOf('done ZZ-1 analyst done');
    expect(done).toBeGreaterThan(0);
    expect(terminal.trail[done + 1]).toBe('working ZZ-1 working');
    expect(terminal.trail.filter((line) => line.startsWith('done '))).toEqual(['done ZZ-1 analyst done', 'done ZZ-1 researcher done']);
  });

  it('state signs: a suspension reports blocked and a resume reports working', async () => {
    const clock = new ManualClock();
    const terminal = new HeldPermissionTerminal();
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'developer' || act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
      await act.permission('Bash', { command: 'git tag zz-signs' });
      return undefined;
    };
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    for (const actor of ['analyst', 'researcher', 'architect']) await finishedNote(record, actor);
    const h = harness(record, { terminal, script, clock });
    await h.engine.baseline();
    const running = h.engine.runUntil('developer');
    while (terminal.asked.length === 0) await new Promise((next) => setImmediate(next));
    await clock.advance(10 * 60_000);
    const result = await running;
    const { run } = openedRun(h);
    const ending = endRun(run, result);
    await clock.advance(2000);
    await ending;
    const resumedTerminal = new SignsTerminal();

    harness(record, { terminal: resumedTerminal, script, store: h.store, snapshot: await latest(h) });

    expect(result).toMatchObject({ status: 'suspended', stop: 'permission-prompt' });
    expect(terminal.states.at(-1)).toMatchObject({ state: 'blocked', kind: 'question' });
    expect(terminal.states.at(-1)?.text).toMatch(/^ZZ-1 permission-prompt: Bash/);
    expect(resumedTerminal.states).toEqual([{ state: 'working', text: 'ZZ-1 working' }]);
  });

  it('state signs: a failed run reports error', async () => {
    const clock = new ManualClock();
    const terminal = new SignsTerminal();
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, clock });
    h.control.redactor.remember('DUMMY', 'dummyvalue0123456789abcdef');
    const { run } = openedRun(h);

    const ending = endRun(run, { status: 'failed', reason: 'the agent ended: dummyvalue0123456789abcdef' });
    await clock.advance(2000);
    await ending;

    expect(terminal.states.at(-1)).toEqual({ state: 'error', text: 'ZZ-1 failed: the agent ended: [secret: DUMMY]' });
  });

  it('state signs: the end state stands before the view closes', async () => {
    const clock = new ManualClock();
    const terminal = new SignsTerminal();
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, clock });
    const { run, endings } = openedRun(h);

    const ending = endRun(run, { status: 'success' });
    const before = await settles(ending);
    const shownBefore = [...terminal.states];
    const releasedBefore = [...endings];
    await clock.advance(1999);
    const almost = await settles(ending);
    await clock.advance(1);
    await ending;

    expect(shownBefore.at(-1)).toEqual({ state: 'done', text: 'ZZ-1 done' });
    expect([before, almost]).toEqual([false, false]);
    expect(releasedBefore).toEqual(['ended', 'released']);
  });

  it('state signs: a hang-up reports no end state', async () => {
    const clock = new ManualClock();
    const terminal = new SignsTerminal();
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, clock });
    const { run } = openedRun(h);

    h.control.promptQueue.hangup();
    await h.control.hangUpChildren();
    const ended = await settles(endRun(run, { status: 'failed', reason: INTERRUPTED }));

    expect(ended).toBe(true);
    expect(terminal.trail.slice(terminal.trail.indexOf('closed'))).toEqual(['closed']);
  });

  it('state signs: no byte without a TTY or under serve', async () => {
    const shown: ViewEvent[] = [];
    const states: ProgramState[] = [];
    const view = new ViewChannel({ view: () => ({ show: (event) => shown.push(event), showState: (state) => states.push(state), close: () => {} }) });
    const piped = await runTerminal(new SecretRedactor());
    const lines = new LineChannel(process.stdin, process.stdout, new SecretRedactor());
    const served = new RemoteOwnerTerminal({ specId: 'ZZ-1', questionMinutes: 10 });

    view.showState({ state: 'working', text: 'ZZ-1 working' });

    expect([piped, lines, served].map((channel) => 'showState' in channel)).toEqual([false, false, false]);
    expect(shown).toEqual([]);
    expect(states).toHaveLength(1);
    piped.close();
    lines.close();
    view.close();
  });
});
