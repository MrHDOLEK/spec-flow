import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { launchedRunners } from '../command-line/start-up/launched-runners.fixture.ts';
import type { AskedQuestion, ChosenAnswer, PermissionAnswer, ShownQuestion } from '../core/process-engine/values/index.ts';
import { actorContextFor, actorOperations, runHangupSteps } from '../processes/spec-flow/api/index.ts';
import { ActorProcesses, actorServerContext, LaunchLog, permissionGate } from '../adapters/coding-agent/index.ts';
import { resultLines } from '../command-line/commands/index.ts';
import { ExecutionScope, hangupHandler } from '../core/process-engine/runtime/index.ts';
import { evolve } from '../core/process-engine/reducers/index.ts';
import type { HumanChannel } from '../core/process-engine/io/index.ts';
import { ended, ScriptedTerminal, scriptedLaunch, type Script } from './actor-script.fixture.ts';
import { ownerAgentCount } from '../processes/spec-flow/rules/index.ts';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { type ActorOutcome, lineText, logLines, type RunEvent, type RunSnapshot } from '../processes/spec-flow/values/index.ts';
import type { KeptSlice } from '../processes/spec-flow/reducers/index.ts';
import { type LocalRunControl, type LocalRunEngine, localRunControl } from '../command-line/start-up/index.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { SpecRunEngine } from '../processes/spec-flow/operators/index.ts';
import { NO_FINAL_REVIEW, noFinalReview } from '../processes/spec-flow/values/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { memoryRunStore } from '../processes/spec-flow/storage/run-store.fixture.ts';
import { type RunStore, runStoreOf } from '../processes/spec-flow/storage/index.ts';
import { DatabaseExecutionStores } from '../adapters/execution-store-database/index.ts';
import { claimExecution } from '../core/process-engine/api/index.ts';
import { SystemClock } from '../lib/clock/index.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';
import type { LaunchStep } from '../command-line/start-up/index.ts';

const folders: string[] = [];

function scratch(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-engine-'));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Harness = {
  record: FakeFlowRecord;
  store: RunStore;
  terminal: HumanChannel;
  control: LocalRunControl;
  engine: LocalRunEngine;
  launches: LaunchStep[];
  ensured: string[];
  joined: string[][];
};

function harness(
  record: FakeFlowRecord,
  options: {
    store?: RunStore;
    terminal?: HumanChannel;
    snapshot?: RunSnapshot;
    script?: Script;
    folder?: string;
    kept?: KeptSlice[];
    waitFor?: readonly string[];
    applied?: (event: RunEvent) => void;
  } = {},
): Harness {
  const folder = options.folder ?? scratch();
  const store = options.store ?? memoryRunStore();
  const terminal = options.terminal ?? new ScriptedTerminal();
  const snapshot = options.snapshot ?? freshSnapshot(/^id: (.*)$/m.exec(record.specText())?.[1] ?? '', false);
  const control = localRunControl(
    {
      record,
      store,
      terminal,
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 30,
      today: () => '2026-12-03',
      ...standInRunDeps(folder),
      waitFor: options.waitFor,
    },
    new ExecutionScope(snapshot, (state) => store.save(state), options.applied),
  );
  const launches: LaunchStep[] = [];
  const ensured: string[] = [];
  const joined: string[][] = [];
  const launch = scriptedLaunch(record, launches, options.script);
  const engine = new SpecRunEngine({
    control,
    specText: async () => record.specText(),
    worktrees: {
      ensure: async (slice) => {
        ensured.push(slice);
        return join(folder, `worktree-${slice}`);
      },
      removeJoined: async (slices) => {
        joined.push(slices);
        const kept = (options.kept ?? []).filter((entry) => slices.includes(entry.slice));
        return { removed: slices.filter((slice) => !kept.some((entry) => entry.slice === slice)), kept };
      },
    },
    runners: launchedRunners(async (run, step, host) => {
      if (launches.length >= LAUNCH_CAP) throw new Error(`the run launched more than ${LAUNCH_CAP} steps: it loops`);
      return launch(run, step, host);
    }),
  });
  return { record, store, terminal, control, engine, launches, ensured, joined };
}

const LAUNCH_CAP = 40;

class OfferedTerminal extends ScriptedTerminal {
  readonly offered: string[][] = [];

  override async choose(question: ShownQuestion): Promise<ChosenAnswer> {
    this.offered.push(question.options.map((option) => option.key));
    return super.choose(question);
  }
}

function sixSlices(builtBy: string): string {
  const slices = [1, 2, 3, 4, 5, 6].flatMap((index) => [`**S${index}, part ${index}**`, '', `- [ ] ${index}. build part ${index}`, '']);
  return [`**Delivers:** none · **Built by:** ${builtBy} · **Extra file:** none`, '', ...slices].join('\n');
}

const bodyWaits: Script = async (act) => {
  if (act.step.noteActor === 'analyst' && act.step.step === 'final-review') {
    await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
    return ended();
  }
  return questionAnswered(act);
};

async function finishedNote(record: FakeFlowRecord, actor: string, entries = 1): Promise<void> {
  await record.openNote(actor, 'hard', actor);
  for (let entry = 0; entry < entries; entry += 1) {
    for (const line of ['work started', 'work written', 'critique settled', 'feedback written']) await record.noteLog(actor, line);
  }
}

function steps(h: Harness): string[] {
  return h.launches.map((step) => `${step.owner}/${step.step}`);
}

async function latest(h: Harness): Promise<RunSnapshot> {
  return (await h.store.latest(/^id: (.*)$/m.exec(h.record.specText())?.[1] ?? '')) as RunSnapshot;
}

const notAFix: () => Script = () => {
  let once = false;
  return async (act) => {
    if (act.step.noteActor !== 'developer' || act.step.role !== 'actor' || act.step.step !== 'settle' || once) return undefined;
    once = true;
    await act.log('critique settled');
    await act.feedback('not a fix: the design is wrong');
    await act.log('feedback written');
    return ended();
  };
};

const questionAnswered: Script = async (act) => {
  if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle') return undefined;
  await act.log('critique settled');
  await act.feedback('question answered: it is 42');
  await act.log('feedback written');
  return ended();
};

async function started(h: Harness): Promise<void> {
  await h.engine.baseline();
}

function resumed(h: Harness, snapshot: RunSnapshot, options: { terminal?: ScriptedTerminal; script?: Script; applied?: (event: RunEvent) => void } = {}): Harness {
  return harness(h.record, { store: h.store, snapshot, ...options });
}

async function mcpCall(h: Harness, actor: string, name: string, args: Record<string, string>): Promise<string> {
  const step: LaunchStep = { owner: actor, noteActor: actor, role: 'actor', step: 'work', cwd: '', prompt: '' };
  const host = {
    askHuman: (questions: readonly AskedQuestion[]) => h.control.askOwner({ owner: actor, sessionId: `session-${actor}` }, actor, [...questions]),
    stopRequested: (stop: string, line: string, entry?: string) => h.control.stopRequested(actor, stop, line, entry),
  };
  const server = actorServerContext(h.control, host, step, () => {});
  const context = actorContextFor(server, h.record.folder.ports, h.record.folder.spec);
  const operation = actorOperations.find((candidate) => candidate.name === name);
  if (operation === undefined) throw new Error(`${name} is not served`);
  return operation.run(context, args);
}

function mcpNoteLog(h: Harness, actor: string, line: string): Promise<string> {
  return mcpCall(h, actor, 'note_log', { line });
}

type HeldWrite = { reached: Promise<void>; release(landed: boolean): void };

function heldVault(h: Harness, command: 'append' | 'create' | 'write'): HeldWrite {
  const vault = h.record.folder.ports.documents;
  const { run, write } = vault;
  let reach = (): void => {};
  let open = (_landed: boolean): void => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const gate = new Promise<boolean>((resolve) => {
    open = resolve;
  });
  const hold = async (): Promise<void> => {
    reach();
    if (!(await gate)) throw new Error('killed before the write');
  };
  vault.run = async (name, params) => {
    if (name === command) await hold();
    return run(name, params);
  };
  vault.write = async (path, content, marker) => {
    if (command === 'write') await hold();
    return write(path, content, marker);
  };
  return {
    reached,
    release: (landed) => {
      vault.run = run;
      vault.write = write;
      open(landed);
    },
  };
}

function heldTerminal(): HumanChannel & { shown: number } {
  const terminal = {
    present: true,
    shown: 0,
    close: () => {},
    choose: () => new Promise<never>(() => {}),
    allowOrDeny: (_permission: unknown, _minutes: number, signal: AbortSignal) =>
      new Promise<PermissionAnswer>((_resolve, reject) => {
        terminal.shown += 1;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  };
  return terminal;
}

async function until(check: () => boolean, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
  return check();
}

async function noteLogTexts(record: FakeFlowRecord, actor: string): Promise<string[]> {
  return logLines(await record.noteText(actor)).map(lineText);
}

describe('run engine', () => {
  it('run: a resume after a failed worktree removal runs the removal again, and not the close commit or the post-mortem agent', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const closeWorktree = record.closeWorktree.bind(record);
    let refusals = 1;
    record.closeWorktree = async () => {
      if (refusals-- > 0) throw new Error('worktree locked');
      return closeWorktree();
    };
    const h = harness(record);
    await started(h);
    await expect(h.engine.runUntil('postmortem')).rejects.toThrow('worktree locked');
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
    expect(snapshot.postmortem).toBe('ended');
    const acts = record.acts.length;
    const again = resumed(h, snapshot);
    expect(await again.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(record.acts.slice(acts)).toEqual(['worktree closed']);
    expect(again.launches).toEqual([]);
    expect(((await h.store.latest('ZZ-1')) as RunSnapshot).postmortem).toBe('done');
  });

  it('run: a feedback that names a boundary move starts the two boundary critics after the hard critic, and the critics limit is not reached', async () => {
    let moved = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'settle' || moved) return undefined;
      moved = true;
      await act.log('critique settled');
      await act.feedback('architect feedback\nboundary moved: the store leaves the engine');
      await act.log('feedback written');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    const architect = h.launches.filter((step) => step.noteActor === 'architect');
    expect(architect.filter((step) => step.role === 'critic').map((step) => step.owner)).toEqual([
      'architect-critic',
      'architect-boundary-scale',
      'architect-boundary-losing-option',
    ]);
    const boundary = architect.filter((step) => step.owner.startsWith('architect-boundary-'));
    expect(boundary[0]?.prompt).toContain("Add units at the Why's scale by the plan's steps, and count the files, the lines and the first limit that breaks.");
    expect(boundary[1]?.prompt).toContain('Argue the strongest losing option.');
    const settles = architect.filter((step) => step.role === 'actor' && step.step === 'settle');
    expect(settles).toHaveLength(2);
    expect(settles[1]?.prompt).toContain('architect-boundary-scale:\nfinding: none\n\narchitect-boundary-losing-option:\nfinding: none');
    const logs = await noteLogTexts(h.record, 'architect');
    expect(logs.filter((text) => text === 'critic started')).toHaveLength(1);
    expect(logs.filter((text) => text.startsWith('boundary critic started: '))).toEqual([
      'boundary critic started: scale',
      'boundary critic started: losing-option',
    ]);
    expect(logs.some((text) => text.includes('limit'))).toBe(false);
  });

  it('run: a feedback that names no boundary move starts no boundary critic', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(h.launches.filter((step) => step.owner.includes('boundary'))).toEqual([]);
    expect((await noteLogTexts(h.record, 'architect')).filter((text) => text.includes('boundary'))).toEqual([]);
  });

  for (const stop of ['usage-limit', 'permission-prompt', 'stalled'] as const) {
    it(`run: with auto, a ${stop} stop after qa's feedback written resumes to the final-review stop, with no close and no pull request`, async () => {
      let stopped = false;
      const script: Script = async (act) => {
        if (act.step.noteActor !== 'qa' || act.step.role !== 'actor' || act.step.step === 'work' || stopped) return undefined;
        stopped = true;
        await act.feedback('qa feedback');
        await act.log('feedback written');
        await act.stop({ stop, detail: 'at 12:00' });
        return ended();
      };
      const h = harness(fakeFlowRecord('ZZ-1'), { script, snapshot: freshSnapshot('ZZ-1', true) });
      await started(h);
      expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop });
      const again = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { script });
      expect(await again.engine.resume(false)).toBeUndefined();
      expect(await again.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'final-review', detail: NO_FINAL_REVIEW });
      expect([...h.launches, ...again.launches].map((step) => step.owner)).not.toContain('close');
      expect(h.record.acts).not.toContain('pull request');
      expect(h.record.folder.place()).toEqual({ step: 'qa', status: 'blocked' });
    });
  }

  it("run: with auto, the gate's final-review stop resumes qa to write the body, and only then asks the owner", async () => {
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.step !== 'final-review') return undefined;
      await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'final-review', detail: NO_FINAL_REVIEW });
    const body = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { terminal: new ScriptedTerminal([]), script });
    const asked = await body.engine.resume(false);
    expect(asked).toEqual({ status: 'suspended', stop: 'final-review', detail: 'final review: waiting on the owner' });
    expect(body.launches.map((step) => `${step.owner}/${step.step}`)).toEqual(['qa/final-review']);
    expect(body.launches[0]?.resumeSession).toMatch(/^session-qa-/);
    const terminal = new ScriptedTerminal([{ key: 'accept', words: 'yes' }]);
    const accepted = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { terminal, script });
    expect(await accepted.engine.resume(false)).toBeUndefined();
    expect(await accepted.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(terminal.shown).toHaveLength(1);
    expect(h.record.acts).toContain('pull request');
    expect(await noteLogTexts(h.record, 'qa')).toContain('final review accepted: yes');
  });

  it("run: with auto, a final review accepted in qa's earlier entry does not pass the gate of its last entry", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'doing' });
    await record.openNote('qa', 'none', 'QA');
    for (const line of ['work started', 'work written', 'feedback written', 'final review accepted: old', 'work started', 'work written', 'feedback written']) {
      await record.noteLog('qa', line);
    }
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'final-review', detail: NO_FINAL_REVIEW });
    expect(h.launches.map((step) => step.owner)).not.toContain('close');
  });

  it('run: a stop during the first boundary critic resumes to both critics, the settle and the hand-on to the developer', async () => {
    let moved = false;
    let stopped = false;
    const script: Script = async (act) => {
      if (act.step.owner === 'architect-boundary-scale' && !stopped) {
        stopped = true;
        await act.stop({ stop: 'usage-limit', detail: '12:00' });
        return ended();
      }
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'settle' || moved) return undefined;
      moved = true;
      await act.log('critique settled');
      await act.feedback('architect feedback\nboundary moved: the store leaves the engine');
      await act.log('feedback written');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'usage-limit' });
    const again = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { script });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(again.launches.slice(0, 3).map((step) => `${step.owner}/${step.step}`)).toEqual([
      'architect-boundary-scale/critique',
      'architect-boundary-losing-option/critique',
      'architect/settle',
    ]);
    expect(again.launches[3]?.owner).toBe('developer');
    expect(h.record.cards).toContain('Developer');
    expect(h.record.cards.filter((card) => card === 'Developer')).toHaveLength(1);
    expect(await noteLogTexts(h.record, 'architect')).toContain('boundary critic ended: losing-option');
  });

  it('run: the architect hands on after the boundary critics only with a feedback written after them', async () => {
    let moved = false;
    let settled = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'settle') return undefined;
      if (!moved) {
        moved = true;
        await act.log('critique settled');
        await act.feedback('architect feedback\nboundary moved: the store leaves the engine');
        await act.log('feedback written');
        return ended();
      }
      if (settled) return undefined;
      settled = true;
      await act.log('critique settled');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    const architect = h.launches.filter((step) => step.noteActor === 'architect' && step.role === 'actor').map((step) => step.step);
    expect(architect.slice(-2)).toEqual(['settle', 'feedback']);
    const logs = await noteLogTexts(h.record, 'architect');
    const lastBoundary = logs.findLastIndex((text) => text.startsWith('boundary critic started'));
    expect(logs.slice(lastBoundary)).toContain('feedback written');
  });

  it('run: a refused close commit keeps the post-mortem ended, stops with close-stopped, and the resume commits, then removes the worktree', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const commit = record.commitClosedSpec.bind(record);
    let refusals = 1;
    record.commitClosedSpec = async () => (refusals-- > 0 ? 'hook refused' : commit());
    const h = harness(record);
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'close-stopped', detail: 'close commit failed: hook refused' });
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
    expect(snapshot.postmortem).toBe('ended');
    expect(record.acts).not.toContain('worktree closed');
    expect(record.folder.place()).toEqual({ step: 'done', status: 'done' });
    const acts = record.acts.length;
    const again = resumed(h, snapshot);
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(record.acts.slice(acts)).toEqual(['spec committed', 'worktree closed']);
    expect(again.launches).toEqual([]);
  });

  it('run: a continue spec enters at the researcher, and the analyst gets no line, no critic and no card move', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'researcher', status: 'todo' });
    await record.openNote('analyst', 'hard', 'Analyst — why');
    await record.noteLog('analyst', 'work written');
    await record.noteLog('analyst', 'feedback written');
    const before = await noteLogTexts(record, 'analyst');
    const h = harness(record);
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(`${h.launches[0]?.owner}/${h.launches[0]?.step}`).toBe('researcher/work');
    expect(h.launches.filter((step) => step.noteActor === 'analyst')).toEqual([]);
    expect(await noteLogTexts(record, 'analyst')).toEqual(before);
    expect(record.cards[0]).toBe('Researcher');
    expect(record.cards).not.toContain('Analyst');
  });

  it('interrupt: the owner stops an actor, gives words, and the same step resumes its session with them, logged once and never counted as a round or a re-entry', async () => {
    const asked: string[] = [];
    const given = ['look at the cache first', ''];
    const terminal = Object.assign(new ScriptedTerminal(), {
      words: async (owner: string) => {
        asked.push(owner);
        return given.shift() ?? '';
      },
    });
    let interruptions = 0;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'work' || interruptions >= 2) return undefined;
      interruptions += 1;
      return { kind: 'interrupted', sessionId: '', text: '' };
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, script });
    await started(h);
    expect(await h.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    const work = h.launches.filter((step) => step.noteActor === 'analyst' && step.role === 'actor' && step.step === 'work');
    expect(work).toHaveLength(3);
    const [first, second, third] = work;
    expect([second?.resumeSession, third?.resumeSession]).toEqual([expect.stringMatching(/^session-analyst-/), expect.stringMatching(/^session-analyst-/)]);
    expect(second?.resumeSession).toBe(third?.resumeSession);
    expect(first?.resumeSession).toBeUndefined();
    expect(work.map((step) => step.contextStart)).toEqual([undefined, undefined, undefined]);
    expect(second?.prompt).toContain('The owner interrupted you.\n\nowner told: look at the cache first');
    expect(second?.prompt).toContain('Check the state of the files before you go on.');
    expect(third?.prompt).toContain('The owner interrupted you and let you go on.');
    expect(asked).toEqual(['analyst', 'analyst']);
    const logs = await noteLogTexts(h.record, 'analyst');
    expect(logs.filter((text) => text === 'owner interrupted')).toHaveLength(2);
    expect(logs.filter((text) => /loop limit|reentr|round/.test(text))).toEqual([]);
    expect(h.launches.filter((step) => step.noteActor === 'analyst' && step.role === 'critic')).toHaveLength(1);
  });

  it('interrupt: a hangup at the words prompt suspends at owner-words, and the resume asks for the words again and resumes the session with them', async () => {
    let shown = false;
    const held = Object.assign(new ScriptedTerminal(), {
      words: (_owner: string, signal: AbortSignal) => {
        shown = true;
        return new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
      },
    });
    let interrupted = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.step !== 'work' || interrupted) return undefined;
      interrupted = true;
      return { kind: 'interrupted', sessionId: '', text: '' };
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal: held, script });
    await started(h);
    const running = h.engine.runUntil('analyst');
    await until(() => shown);
    await hangupHandler(runHangupSteps(h.control, () => {}))('SIGHUP');
    await running;
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
    expect([snapshot.status, snapshot.stop, snapshot.stopDetail]).toEqual(['suspended', 'owner-words', "interrupted, waiting for the owner's words"]);
    expect(snapshot.queue).toEqual([{ kind: 'words', owner: 'analyst', noteActor: 'analyst', sessionId: expect.stringMatching(/^session-analyst-/) }]);
    expect(await noteLogTexts(h.record, 'analyst')).toContain("run suspended: owner-words: interrupted, waiting for the owner's words");
    const sessionId = snapshot.queue[0]?.sessionId;
    const asked: string[] = [];
    const answering = Object.assign(new ScriptedTerminal(), {
      words: async (owner: string) => {
        asked.push(owner);
        return 'look again';
      },
    });
    const again = resumed(h, snapshot, { terminal: answering });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(asked).toEqual(['analyst']);
    const [resumedLaunch] = again.launches;
    expect(resumedLaunch?.resumeSession).toBe(sessionId);
    expect(resumedLaunch?.prompt).toContain('owner told: look again');
  });

  it('context limit: a hand-off goes on in a fresh session that logs fresh session, and a critic at the limit restarts without a second critic started', async () => {
    const handedOff = new Set<string>();
    const script: Script = async (act) => {
      const { step } = act;
      const key = `${step.role}/${step.step}`;
      if (step.noteActor !== 'analyst' || (step.role !== 'critic' && step.step !== 'work')) return undefined;
      if (step.contextStart === 'fresh') {
        await act.log('work written');
        return ended();
      }
      if (handedOff.has(key)) return undefined;
      handedOff.add(key);
      if (step.role === 'critic') return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'restart' } };
      await act.log('hand-off written: analyst');
      return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'hand-off', name: 'analyst', written: true, next: 'fresh' } };
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    const analyst = h.launches.filter((step) => step.noteActor === 'analyst');
    expect(analyst.filter((step) => step.step === 'work').map((step) => step.contextStart)).toEqual([undefined, 'fresh']);
    expect(analyst.filter((step) => step.role === 'critic')).toHaveLength(2);
    const logs = await noteLogTexts(h.record, 'analyst');
    expect(logs.filter((text) => text.startsWith('work started'))).toEqual([]);
    expect(logs.indexOf('fresh session: analyst')).toBeGreaterThan(logs.indexOf('hand-off written: analyst'));
    expect(logs).toContain('critic restarted: context-limit');
    expect(logs.filter((text) => text.startsWith('critic started'))).toHaveLength(1);
  });

  it.each([
    { waitFor: ['context-hand-off'], offered: [['fresh', 'go-on']], assumed: [] },
    { waitFor: [], offered: [], assumed: ['analyst context-hand-off: fresh, assumed — auto, 2026-12-03'] },
  ])('context hand-off: under auto, the hand-off question waits for the owner only when auto.waitFor is $waitFor', async ({ waitFor, offered, assumed }) => {
    let handedOff = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'work' || handedOff) return undefined;
      handedOff = true;
      return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'hand-off', name: 'analyst', written: true, next: 'ask' } };
    };
    const terminal = new OfferedTerminal([{ key: 'fresh', words: '' }]);
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, script, snapshot: freshSnapshot('ZZ-1', true), waitFor });
    await started(h);

    await h.engine.runUntil('analyst');

    expect({ offered: terminal.offered, assumed: h.record.decisions.filter((line) => line.includes('context-hand-off')) }).toEqual({ offered, assumed });
  });

  it('run: a fix spec enters at the developer, and opens no analyst note', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    const h = harness(record);
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(`${h.launches[0]?.owner}/${h.launches[0]?.step}`).toBe('developer/work');
    expect(await record.noteText('analyst')).toBeUndefined();
    expect(record.cards).not.toContain('Analyst');
  });

  it('run: a change spec enters at the analyst', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    expect(await h.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    expect(`${h.launches[0]?.owner}/${h.launches[0]?.step}`).toBe('analyst/work');
    expect(h.record.cards[0]).toBe('Analyst');
  });

  it('run: a question spec moves its card to Done once', async () => {
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle') return undefined;
      await act.log('critique settled');
      await act.feedback('question answered: it is 42');
      await act.log('feedback written');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(h.record.cards).toEqual(['Analyst', 'Done']);
  });

  for (const stop of ['usage-limit', 'stalled'] as const) {
    it(`run: a ${stop} stop during a settle keeps the critic's findings, and the resume settles them with no new critic`, async () => {
      let stopped = false;
      const script: Script = async (act) => {
        if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle' || stopped) return undefined;
        stopped = true;
        await act.stop({ stop, detail: 'at 12:00' });
        return ended();
      };
      const h = harness(fakeFlowRecord('ZZ-1'), { script });
      await started(h);
      expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop });
      const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
      expect(snapshot.findings.analyst).toBe('finding: none');
      const again = resumed(h, snapshot, { script });
      expect(await again.engine.resume(false)).toBeUndefined();
      expect(await again.engine.runUntil('analyst')).toEqual({ status: 'continue' });
      expect(`${again.launches[0]?.owner}/${again.launches[0]?.step}`).toBe('analyst/settle');
      expect((await noteLogTexts(h.record, 'analyst')).filter((text) => text === 'critic started')).toHaveLength(1);
    });
  }

  it('run: a boundary critic that logs no boundary critic ended stops the run at blocks, and the resume runs it again with one findings block', async () => {
    let moved = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'settle' || moved) return undefined;
      moved = true;
      await act.log('critique settled');
      await act.feedback('architect feedback\nboundary moved: the store leaves the engine');
      await act.log('feedback written');
      return ended();
    };
    const record = fakeFlowRecord('ZZ-1');
    const noteLog = record.noteLog.bind(record);
    let dropEnded = true;
    record.noteLog = async (actor, line, recorder) => (dropEnded && line.startsWith('boundary critic ended') ? undefined : noteLog(actor, line, recorder));
    const terminal = new ScriptedTerminal([]);
    const h = harness(record, { script, terminal });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'blocks', detail: 'boundary critic scale logged no end' });
    expect(terminal.shown).toEqual([]);
    expect(h.launches.filter((step) => step.owner.startsWith('architect-boundary-'))).toHaveLength(1);
    expect(record.folder.place()).toEqual({ step: 'architect', status: 'blocked' });
    dropEnded = false;
    const again = resumed(h, await latest(h), { script });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('architect')).toEqual({ status: 'continue' });
    expect(steps(again).slice(0, 3)).toEqual(['architect-boundary-scale/critique', 'architect-boundary-losing-option/critique', 'architect/settle']);
    expect(again.launches[2]?.prompt.split('architect-boundary-scale:')).toHaveLength(2);
  });

  it('run: a re-entry limit after not a fix: that the owner stops asks the same question at each resume, and the architect runs only after an answer', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    await finishedNote(record, 'architect', 3);
    const script = notAFix();
    const h = harness(record, { script, terminal: new ScriptedTerminal([{ key: 'stop', words: '' }]) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    const stopped = new ScriptedTerminal([{ key: 'stop', words: '' }]);
    const again = resumed(h, await latest(h), { script, terminal: stopped });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    expect(stopped.shown).toHaveLength(1);
    expect(again.launches).toEqual([]);
    expect(record.folder.place()).toEqual({ step: 'architect', status: 'blocked' });
    const more = new ScriptedTerminal([{ key: 'more', words: '1' }]);
    const answered = resumed(h, await latest(h), { script, terminal: more });
    expect(await answered.engine.resume(false)).toBeUndefined();
    expect(await answered.engine.runUntil('architect')).toEqual({ status: 'continue' });
    expect(more.shown).toHaveLength(1);
    expect(steps(answered)[0]).toBe('architect/work');
    expect(await noteLogTexts(record, 'architect')).toContain('work started: not a fix: the design is wrong');
    expect(record.cards).toEqual(['Architect', 'Developer']);
  });

  it('run: a re-entry limit after a final review rejection asks the same question at the resume, and launches nothing', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'blocked' });
    for (const actor of ['analyst', 'researcher', 'developer', 'qa']) await finishedNote(record, actor);
    await finishedNote(record, 'architect', 3);
    const snapshot = freshSnapshot('ZZ-1', false);
    Object.assign(snapshot, { status: 'suspended', stop: 'final-review', stopDetail: 'final review: waiting on the owner' });
    const h = harness(record, { snapshot, terminal: new ScriptedTerminal([{ key: 'architect', words: 'the store is wrong' }, { key: 'stop', words: '' }]) });
    await started(h);
    expect(await h.engine.resume(false)).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    const stopped = new ScriptedTerminal([{ key: 'stop', words: '' }]);
    const again = resumed(h, await latest(h), { terminal: stopped });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    expect(stopped.shown).toHaveLength(1);
    expect(again.launches).toEqual([]);
    expect(record.folder.place()).toEqual({ step: 'architect', status: 'blocked' });
    expect(record.cards).toEqual([]);
  });

  it('run: a re-entry limit after leaving auto asks the same question at the resume, and launches nothing', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    await finishedNote(record, 'architect', 3);
    record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([{ key: 'change', words: 'other y' }, { key: 'stop', words: '' }]) });
    await started(h);
    expect(await h.engine.leaveAuto()).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    const stopped = new ScriptedTerminal([{ key: 'stop', words: '' }]);
    const again = resumed(h, await latest(h), { terminal: stopped });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    expect(stopped.shown).toHaveLength(1);
    expect(again.launches).toEqual([]);
    expect(record.folder.place()).toEqual({ step: 'architect', status: 'blocked' });
  });

  it('run: with auto, a question spec stops at final-review after question answered:, the analyst writes the body, and an accept closes it', async () => {
    const script: Script = async (act) => {
      if (act.step.noteActor === 'analyst' && act.step.step === 'final-review') {
        await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
        return ended();
      }
      return questionAnswered(act);
    };
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script, snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([]) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'final-review', detail: noFinalReview('analyst') });
    expect(steps(h)).toEqual(['analyst/work', 'analyst-critic/critique', 'analyst/settle']);
    expect(h.record.acts).not.toContain('pull request');
    expect(h.record.folder.place()).toEqual({ step: 'analyst', status: 'blocked' });
    const body = resumed(h, await latest(h), { script, terminal: new ScriptedTerminal([]) });
    expect(await body.engine.resume(false)).toEqual({ status: 'suspended', stop: 'final-review', detail: 'final review: waiting on the owner' });
    expect(steps(body)).toEqual(['analyst/final-review']);
    const terminal = new ScriptedTerminal([{ key: 'accept', words: 'yes' }]);
    const accepted = resumed(h, await latest(h), { script, terminal });
    expect(await accepted.engine.resume(false)).toBeUndefined();
    expect(await accepted.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(terminal.shown).toHaveLength(1);
    const log = await noteLogTexts(h.record, 'analyst');
    expect(log).toContain('final review accepted: yes');
    expect(log).toContain('pull request: https://example.invalid/pull/1');
    expect(h.record.cards).toEqual(['Analyst', 'Done']);
  });

  it("run: a question spec whose post-mortem proposes actions stops at postmortem-actions, with the stop line in the analyst's note", async () => {
    const script: Script = async (act) => {
      if (act.step.role === 'postmortem') {
        await act.stop({ stop: 'postmortem-actions', detail: '1 action' });
        return ended();
      }
      return questionAnswered(act);
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'postmortem-actions' });
    expect(await noteLogTexts(h.record, 'analyst')).toContain('run suspended: postmortem-actions: 1 action');
  });

  it("run: a question spec writes the worktree line after close into the analyst's note", async () => {
    const record = fakeFlowRecord('ZZ-1');
    record.closeWorktree = async () => 'worktree removed: /x';
    const h = harness(record, { script: questionAnswered });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(await noteLogTexts(record, 'analyst')).toContain('worktree removed: /x');
  });

  it('run: a stall after feedback written inside a settle resumes to the next actor with no second settle', async () => {
    let stopped = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle' || stopped) return undefined;
      stopped = true;
      await act.log('critique settled');
      await act.feedback('analyst feedback');
      await act.log('feedback written');
      await act.stop({ stop: 'stalled', detail: '15 minutes' });
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'stalled' });
    const again = resumed(h, await latest(h), { script });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('researcher')).toEqual({ status: 'continue' });
    expect(steps(again)[0]).toBe('researcher/work');
    expect(again.launches.filter((step) => step.noteActor === 'analyst')).toEqual([]);
    expect((await noteLogTexts(h.record, 'analyst')).filter((text) => text === 'critique settled')).toHaveLength(1);
  });

  it('run: a usage-limit after critique settled resumes to the feedback with no second settle', async () => {
    let stopped = false;
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle' || stopped) return undefined;
      stopped = true;
      await act.log('critique settled');
      await act.stop({ stop: 'usage-limit', detail: '12:00' });
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'usage-limit' });
    const again = resumed(h, await latest(h), { script });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('researcher')).toEqual({ status: 'continue' });
    expect(steps(again).slice(0, 2)).toEqual(['analyst/feedback', 'researcher/work']);
    expect((await noteLogTexts(h.record, 'analyst')).filter((text) => text === 'critique settled')).toHaveLength(1);
  });

  it('run: leaving auto at the postmortem-actions stop of a closed spec writes the answers into Clarify and reopens no actor', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'done', status: 'done', auto: 'true' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) await finishedNote(record, actor);
    record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const snapshot = freshSnapshot('ZZ-1', true);
    Object.assign(snapshot, { postmortem: 'entry', actor: 'postmortem' });
    const h = harness(record, { snapshot, terminal: new ScriptedTerminal([{ key: 'change', words: 'other y' }]) });
    await started(h);
    const before = await noteLogTexts(record, 'architect');
    expect(await h.engine.leaveAuto()).toBeUndefined();
    expect(record.folder.place()).toEqual({ step: 'done', status: 'done' });
    expect(record.cards).toEqual([]);
    expect(await noteLogTexts(record, 'architect')).toEqual(before);
    expect(await record.clarify('architect')).toContain('leaving auto: change. "other y"');
    expect((await noteLogTexts(record, 'qa')).at(-1)).toBe('leaving auto: the spec is closed, so no actor runs again: architect');
  });

  it("run: a start with no saved run at the architect's clarify stop asks the open questions, with no new critic", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'architect', status: 'blocked' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    await record.openNote('architect', 'hard', 'architect');
    for (const line of ['work started', 'work written', 'critic started']) await record.noteLog('architect', line);
    await record.setSection('architect', 'Clarify', '### A-Q1 — which store?\n**Answer:** —');
    await record.noteLog('architect', 'run suspended: clarify: A-Q1');
    const h = harness(record);
    await started(h);
    expect(await h.engine.runUntil('architect')).toEqual({ status: 'continue' });
    expect(steps(h)[0]).toBe('architect/clarify');
    expect(h.launches[0]?.prompt).toContain('ask_owner');
    expect(h.launches.filter((step) => step.owner === 'architect-critic')).toEqual([]);
    expect((await noteLogTexts(record, 'architect')).filter((text) => text === 'critic started')).toHaveLength(1);
  });

  it('run: a start with no saved run at a clarify stop that came before any critic starts the critic', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'analyst', status: 'blocked' });
    await record.openNote('analyst', 'hard', 'analyst');
    for (const line of ['work started', 'work written']) await record.noteLog('analyst', line);
    await record.setSection('analyst', 'Clarify', '### Q1 — build it?\n**Answer:** —');
    await record.noteLog('analyst', 'run suspended: clarify: Q1');
    const h = harness(record);
    await started(h);
    expect(await h.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    expect(steps(h).slice(0, 2)).toEqual(['analyst-critic/critique', 'analyst/settle']);
  });

  it('run: a resume of the leaving-auto clarify stop asks the auto answers again and turns auto off', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher', 'architect']) await finishedNote(record, actor);
    record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([], false) });
    await started(h);
    expect(await h.engine.leaveAuto()).toMatchObject({ status: 'suspended', stop: 'clarify', detail: 'leaving auto' });
    const terminal = new ScriptedTerminal([{ key: 'keep', words: 'fine' }]);
    const again = resumed(h, await latest(h), { terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(terminal.shown).toEqual(['architect: **Answer:** assumed — auto y']);
    expect((await latest(h)).auto).toBe(false);
    expect(record.acts).toContain('auto false');
  });

  it("run: with auto, the resume after reopened asks the reopened question live, and the owner's words go under it", async () => {
    let reopened = false;
    const question = { id: 'A1', options: [{ key: 'keep', label: 'keep the store' }, { key: 'drop', label: 'drop the store' }], recommended: 'keep' };
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'settle') return undefined;
      if (!reopened) {
        reopened = true;
        await act.record.setSection('analyst', 'Clarify', '### A1 — keep the store?\n**Answer:** —');
        await act.stop({ stop: 'reopened', detail: 'A1: a finding changes the owner answer' });
        return ended();
      }
      await act.ask([question]);
      await act.log('critique settled');
      await act.feedback('analyst feedback');
      await act.log('feedback written');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'reopened' });
    const terminal = new ScriptedTerminal([{ key: 'drop', words: 'drop it' }]);
    const again = resumed(h, await latest(h), { script, terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    expect(terminal.shown).toHaveLength(1);
    expect(again.launches[0]?.prompt).toContain('asks the owner live');
    expect(await h.record.clarify('analyst')).toContain('"drop it" (owner');
  });

  it('run: six slices with an assumed who-builds answer stop at agents-over-5 before any slice, and the resume asks the count live', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    const slices = [1, 2, 3, 4, 5, 6].flatMap((index) => [`**S${index}, part ${index}**`, '', `- [ ] ${index}. build part ${index}`, '']);
    record.writeSpecSection('Plan', ['**Delivers:** none · **Built by:** orchestrator over 6 agents (assumed — auto, 2026-12-03) · **Extra file:** none', '', ...slices].join('\n'));
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'agents-over-5' });
    expect(h.launches.filter((step) => step.role === 'slice')).toEqual([]);
    expect(record.folder.place()).toEqual({ step: 'developer', status: 'blocked' });
    const terminal = new ScriptedTerminal([{ key: 'all', words: 'six is fine' }]);
    const again = resumed(h, await latest(h), { terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('developer')).toEqual({ status: 'continue' });
    expect(terminal.shown).toHaveLength(1);
    expect(terminal.shown[0]).toContain('6 slices');
    expect(again.launches.filter((step) => step.role === 'slice')).toHaveLength(6);
    expect(await record.clarify('developer')).toContain('agents at once: 6');
    expect(again.launches.filter((step) => step.role === 'actor').map((step) => step.prompt)).not.toContainEqual(expect.stringContaining('asks the owner live'));
  });

  it("run: six slices with a Built by in the owner's words that names six run all six at once with no stop", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    const slices = [1, 2, 3, 4, 5, 6].flatMap((index) => [`**S${index}, part ${index}**`, '', `- [ ] ${index}. build part ${index}`, '']);
    record.writeSpecSection('Plan', ['**Delivers:** none · **Built by:** orchestrator over 6 agents ("sześć naraz", owner, 2026-12-03) · **Extra file:** none', '', ...slices].join('\n'));
    let running = 0;
    let peak = 0;
    const script: Script = async (act) => {
      if (act.step.role !== 'slice') return undefined;
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return ended('slice built');
    };
    const h = harness(record, { script });
    await started(h);
    expect(await h.engine.runUntil('developer')).toEqual({ status: 'continue' });
    expect(h.launches.filter((step) => step.role === 'slice')).toHaveLength(6);
    expect(peak).toBe(6);
  });

  it('run: with auto, a resume of the paused-rows stop asks only the open rows, not the accept again', async () => {
    const record = fakeFlowRecord('ZZ-1', { auto: 'true' });
    record.writeSpecSection('Plan', ['| Behaviour | Where | Command | Result |', '|---|---|---|---|', '| deploys | cluster | `make deploy` | ⏸ final review: make deploy |'].join('\n'));
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.step !== 'final-review') return undefined;
      await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    };
    const h = harness(record, { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    await h.engine.runUntil('postmortem');
    const body = resumed(h, await latest(h), { script });
    await body.engine.resume(false);
    const accepting = resumed(h, await latest(h), { script, terminal: new ScriptedTerminal([{ key: 'accept', words: 'yes' }]) });
    expect(await accepting.engine.resume(false)).toMatchObject({ status: 'suspended', stop: 'final-review', detail: '1 paused rows wait on the owner' });
    const terminal = new ScriptedTerminal([{ key: 'shown', words: 'deployed' }]);
    const rows = resumed(h, await latest(h), { script, terminal });
    expect(await rows.engine.resume(false)).toBeUndefined();
    expect(await rows.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(terminal.shown).toEqual(['⏸ make deploy: what did it show?']);
    expect(record.specText()).toContain('✅ deployed (owner, 2026-12-03)');
    expect((await noteLogTexts(record, 'qa')).filter((text) => text.startsWith('final review accepted'))).toEqual(['final review accepted: yes']);
  });

  it('run: with auto and the store deleted at the paused-rows stop, a start asks only the open rows and closes', async () => {
    const record = fakeFlowRecord('ZZ-1', { auto: 'true' });
    record.writeSpecSection('Plan', ['| Behaviour | Where | Command | Result |', '|---|---|---|---|', '| deploys | cluster | `make deploy` | ⏸ final review: make deploy |'].join('\n'));
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.step !== 'final-review') return undefined;
      await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    };
    const h = harness(record, { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    await h.engine.runUntil('postmortem');
    await resumed(h, await latest(h), { script }).engine.resume(false);
    await resumed(h, await latest(h), { script, terminal: new ScriptedTerminal([{ key: 'accept', words: 'yes' }]) }).engine.resume(false);
    const terminal = new ScriptedTerminal([{ key: 'shown', words: 'deployed' }]);
    const fresh = harness(record, { script, terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await started(fresh);
    expect(await fresh.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(terminal.shown).toEqual(['⏸ make deploy: what did it show?']);
    expect(record.specText()).toContain('✅ deployed (owner, 2026-12-03)');
  });

  it('run: with the store deleted at a re-entry limit stop, a start asks the same question again from the note', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    await finishedNote(record, 'architect', 3);
    const h = harness(record, { script: notAFix(), terminal: new ScriptedTerminal([{ key: 'stop', words: '' }]) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    const stopped = new ScriptedTerminal([{ key: 'stop', words: '' }]);
    const fresh = harness(record, { terminal: stopped });
    await started(fresh);
    expect(await fresh.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    expect(stopped.shown).toHaveLength(1);
    expect(fresh.launches).toEqual([]);
    const more = new ScriptedTerminal([{ key: 'more', words: '1' }]);
    const answered = harness(record, { terminal: more });
    await started(answered);
    expect(await answered.engine.runUntil('architect')).toEqual({ status: 'continue' });
    expect(steps(answered)[0]).toBe('architect/work');
    expect(await noteLogTexts(record, 'architect')).toContain('work started: not a fix: the design is wrong');
  });

  it('run: an accept at the resume of a re-entry limit logs it in the note, hands on, and asks nothing again', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    await finishedNote(record, 'architect', 3);
    const h = harness(record, { script: notAFix(), terminal: new ScriptedTerminal([{ key: 'stop', words: '' }]) });
    await started(h);
    await h.engine.runUntil('postmortem');
    const terminal = new ScriptedTerminal([{ key: 'accept', words: 'go on' }]);
    const again = resumed(h, await latest(h), { terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('developer')).toEqual({ status: 'continue' });
    expect(terminal.shown).toHaveLength(1);
    expect(await noteLogTexts(record, 'architect')).toContain('limit accepted: reentries: go on');
    expect(steps(again)[0]).toBe('developer/work');
  });

  it("run: with auto, the architect's own agents-over-5 stop resumes the architect, and its who-builds question goes to the owner live", async () => {
    let stopped = false;
    const question = { id: 'A-Q9', options: [{ key: 'five', label: '5 agents' }, { key: 'six', label: '6 agents' }], recommended: 'five' };
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'settle') return undefined;
      if (!stopped) {
        stopped = true;
        await act.record.setSection('architect', 'Clarify', '### A-Q9 — who builds: 6 agents at once?\n**Answer:** —');
        await act.stop({ stop: 'agents-over-5', detail: 'who builds: 6 agents, the owner answers' });
        return ended();
      }
      await act.ask([question]);
      await act.log('critique settled');
      await act.feedback('architect feedback');
      await act.log('feedback written');
      return ended();
    };
    const record = fakeFlowRecord('ZZ-1', { step: 'architect', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher']) await finishedNote(record, actor);
    const h = harness(record, { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'agents-over-5' });
    const terminal = new ScriptedTerminal([{ key: 'six', words: 'sześć' }]);
    const again = resumed(h, await latest(h), { script, terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('architect')).toEqual({ status: 'continue' });
    expect(terminal.shown).toEqual(['### A-Q9 — who builds: 6 agents at once?']);
    expect(steps(again)[0]).toBe('architect/settle');
    expect(again.launches[0]?.prompt).toContain('asks the owner live');
    expect(await record.clarify('architect')).toContain('"sześć" (owner');
  });

  it("run: qa's own agents-over-5 stop for its groups resumes qa, which asks its question, and the run asks no slice count", async () => {
    let stopped = false;
    const question = { id: 'Q-G1', options: [{ key: 'five', label: '5 groups at once' }, { key: 'seven', label: '7 groups at once' }], recommended: 'five' };
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
      if (!stopped) {
        stopped = true;
        await act.record.setSection('qa', 'Clarify', '### Q-G1 — run 7 groups of gate rows at once?\n**Answer:** —');
        await act.stop({ stop: 'agents-over-5', detail: '7 groups of gate rows' });
        return ended();
      }
      await act.ask([question]);
      return undefined;
    };
    const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'doing' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer']) await finishedNote(record, actor);
    const h = harness(record, { script });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'agents-over-5' });
    const terminal = new ScriptedTerminal([{ key: 'seven', words: 'all seven' }]);
    const again = resumed(h, await latest(h), { script, terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(await again.engine.runUntil('qa')).toEqual({ status: 'continue' });
    expect(terminal.shown).toEqual(['### Q-G1 — run 7 groups of gate rows at once?']);
    expect(await record.clarify('qa')).toContain('"all seven" (owner');
    expect(await record.clarify('developer')).not.toContain('agents at once');
  });

  it("run: with the store deleted at the run's own agents-over-5 stop, a start asks the count live", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    record.writeSpecSection('Plan', sixSlices('orchestrator over 6 agents (assumed — auto, 2026-12-03)'));
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'agents-over-5' });
    const terminal = new ScriptedTerminal([{ key: 'all', words: 'six' }]);
    const fresh = harness(record, { terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await started(fresh);
    expect(await fresh.engine.runUntil('developer')).toEqual({ status: 'continue' });
    expect(terminal.shown).toHaveLength(1);
    expect(terminal.shown[0]).toContain('6 slices');
    expect(fresh.launches.filter((step) => step.role === 'slice')).toHaveLength(6);
  });

  it("run: a question spec's final review offers only the actors that have a note", async () => {
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script: bodyWaits, snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([]) });
    await started(h);
    await h.engine.runUntil('postmortem');
    await resumed(h, await latest(h), { script: bodyWaits }).engine.resume(false);
    const terminal = new OfferedTerminal([{ key: 'analyst', words: 'answer it differently' }]);
    await resumed(h, await latest(h), { script: bodyWaits, terminal }).engine.resume(false);
    expect(terminal.offered).toEqual([['accept', 'analyst']]);
  });

  it('run: with auto and the store deleted at the owner\'s final-review question, a start asks the owner and does not write the body again', async () => {
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script: bodyWaits, snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([]) });
    await started(h);
    await h.engine.runUntil('postmortem');
    await resumed(h, await latest(h), { script: bodyWaits }).engine.resume(false);
    const terminal = new ScriptedTerminal([{ key: 'accept', words: 'yes' }]);
    const fresh = harness(h.record, { script: bodyWaits, terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await started(fresh);
    expect(await fresh.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(terminal.shown).toHaveLength(1);
    expect(steps(fresh)).not.toContain('analyst/final-review');
  });

  it('run: a store that still names the missing body at a written final review asks the owner and does not write the body again', async () => {
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script: bodyWaits, snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([]) });
    await started(h);
    await h.engine.runUntil('postmortem');
    await resumed(h, await latest(h), { script: bodyWaits }).engine.resume(false);
    const stale = { ...(await latest(h)), stop: 'final-review', stopDetail: noFinalReview('analyst') } as RunSnapshot;
    const terminal = new ScriptedTerminal([{ key: 'accept', words: 'yes' }]);
    const again = resumed(h, stale, { script: bodyWaits, terminal });
    expect(await again.engine.resume(false)).toBeUndefined();
    expect(terminal.shown).toHaveLength(1);
    expect(steps(again)).toEqual([]);
  });

  it('run: with auto and the store deleted after reopened, a start asks live with no new critic', async () => {
    let reopened = false;
    const question = { id: 'A1', options: [{ key: 'keep', label: 'keep' }, { key: 'drop', label: 'drop' }], recommended: 'keep' };
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || (act.step.step !== 'settle' && act.step.step !== 'clarify')) return undefined;
      if (!reopened) {
        reopened = true;
        await act.record.setSection('analyst', 'Clarify', '### A1 — keep the store?\n**Answer:** —');
        await act.stop({ stop: 'reopened', detail: 'A1' });
        return ended();
      }
      await act.ask([question]);
      await act.log('critique settled');
      await act.feedback('analyst feedback');
      await act.log('feedback written');
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1', { auto: 'true' }), { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toMatchObject({ status: 'suspended', stop: 'reopened' });
    const terminal = new ScriptedTerminal([{ key: 'drop', words: 'drop it' }]);
    const fresh = harness(h.record, { script, terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await started(fresh);
    expect(await fresh.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    expect(steps(fresh)[0]).toBe('analyst/clarify');
    expect(fresh.launches.filter((step) => step.role === 'critic')).toEqual([]);
    expect(terminal.shown).toHaveLength(1);
  });

  it("run: a Built by value without the owner's words names no count", () => {
    expect(ownerAgentCount('**Built by:** orchestrator over 6 agents · **Extra file:** none', undefined)).toBeUndefined();
    expect(ownerAgentCount('**Built by:** orchestrator over 6 agents ("sześć", owner, 2026-12-03) · **Extra file:** none', undefined)).toBe(6);
  });

  it("run: the run's count answer counts only inside the developer's ## Clarify", () => {
    const builtBy = '**Built by:** orchestrator over 6 agents (assumed — auto, 2026-12-03) · x';
    const quoted = '# Developer\n\n## Clarify\n\n- nothing to ask\n\n## Critique\n\n- the line agents at once: 9. "x" (owner, 2026-12-04) is old\n';
    const answered = '# Developer\n\n## Clarify\n\n- 2026-12-04 10:00 — agents at once: 3. "trzy" (owner, 2026-12-04)\n\n## Critique\n';
    expect(ownerAgentCount(builtBy, quoted)).toBeUndefined();
    expect(ownerAgentCount(builtBy, answered)).toBe(3);
  });

  it("run: a hangup while close or the post-mortem runs writes run interrupted into the closing actor's note", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'done', status: 'done' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) await finishedNote(record, actor);
    const h = harness(record);
    await started(h);
    h.control.apply({ kind: 'fields-set', fields: { actor: 'postmortem' } });
    await runHangupSteps(h.control, () => {}).writeInterrupted('SIGHUP');
    expect((await noteLogTexts(record, 'qa')).at(-1)).toBe('run interrupted: SIGHUP');
  });

  it("run: a foreign line found after close stops the run with the line in the closing actor's note", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'done', status: 'done' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) await finishedNote(record, actor);
    const h = harness(record);
    await started(h);
    h.control.apply({ kind: 'fields-set', fields: { actor: 'postmortem' } });
    await record.outsideLog('qa', 'a line by hand');
    expect(await h.engine.checkForeign(false)).toMatchObject({ status: 'suspended', stop: 'foreign-line' });
    expect((await noteLogTexts(record, 'qa')).at(-1)).toMatch(/^run suspended: foreign-line: /);
  });

  it('run: leaving auto after a final review rejected to the developer accepts no final review', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher', 'architect', 'developer', 'qa']) await finishedNote(record, actor);
    await record.noteLog('developer', 'work started: final review: redo the parser');
    record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const h = harness(record, { snapshot: freshSnapshot('ZZ-1', true), terminal: new ScriptedTerminal([{ key: 'keep', words: 'fine' }]) });
    await started(h);
    expect(await h.engine.leaveAuto()).toBeUndefined();
    expect(await noteLogTexts(record, 'qa')).not.toContain('final review accepted: leaving auto');
    expect(record.folder.place()).toEqual({ step: 'developer', status: 'doing' });
  });

  it('run: leaving auto with changed answers of two actors sends the spec to the earliest one, and the later one runs again when the flow reaches it', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing', auto: 'true' });
    for (const actor of ['analyst', 'researcher', 'architect']) {
      await record.openNote(actor, 'hard', actor);
      for (const line of ['work started', 'work written', 'critique settled', 'feedback written']) await record.noteLog(actor, line);
    }
    record.autoAnswers = async () => 'analyst: **Answer:** assumed — auto x\narchitect: **Answer:** assumed — auto y';
    const terminal = new ScriptedTerminal([{ key: 'change', words: 'other x' }, { key: 'change', words: 'other y' }]);
    const h = harness(record, { terminal, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.leaveAuto()).toBeUndefined();
    expect(record.folder.place()).toEqual({ step: 'analyst', status: 'doing' });
    expect(record.cards).toEqual(['Analyst']);
    expect(await noteLogTexts(record, 'architect')).not.toContain('work started: owner: other y');
    expect(await record.noteText('architect')).toContain('leaving auto: change. "other y"');
    expect(await h.engine.runUntil('architect')).toEqual({ status: 'continue' });
    const work = h.launches.filter((step) => step.role === 'actor' && step.step === 'work').map((step) => step.owner);
    expect(work).toEqual(['analyst', 'researcher', 'architect']);
  });

  it('run: leaving auto at the final review uses that round as the review, and a kept answer goes on to close', async () => {
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.role !== 'actor' || act.step.step === 'work') return undefined;
      await act.feedback('qa feedback');
      await act.log('feedback written');
      await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    expect(await h.engine.runUntil('postmortem')).toEqual({ status: 'suspended', stop: 'final-review', detail: 'final review: waiting on the owner' });
    h.record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const terminal = new ScriptedTerminal([{ key: 'keep', words: 'fine' }]);
    const leaving = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { terminal, script });
    expect(await leaving.engine.resume(false, { leavingAuto: true })).toBeUndefined();
    expect(await leaving.engine.leaveAuto()).toBeUndefined();
    expect(terminal.shown).toEqual(['architect: **Answer:** assumed — auto y']);
    expect(await noteLogTexts(h.record, 'qa')).toContain('final review accepted: leaving auto');
    expect(await leaving.engine.runUntil('postmortem')).toEqual({ status: 'success' });
    expect(leaving.launches.map((step) => step.owner)).toEqual(['close', 'postmortem']);
  });

  it('run: leaving auto at the final review with a changed answer sends the spec back to that actor, with no final review accepted', async () => {
    const script: Script = async (act) => {
      if (act.step.noteActor !== 'qa' || act.step.role !== 'actor' || act.step.step === 'work') return undefined;
      await act.feedback('qa feedback');
      await act.log('feedback written');
      await act.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { script, snapshot: freshSnapshot('ZZ-1', true) });
    await started(h);
    await h.engine.runUntil('postmortem');
    h.record.autoAnswers = async () => 'architect: **Answer:** assumed — auto y';
    const terminal = new ScriptedTerminal([{ key: 'change', words: 'other y' }]);
    const leaving = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { terminal, script });
    expect(await leaving.engine.resume(false, { leavingAuto: true })).toBeUndefined();
    expect(await leaving.engine.leaveAuto()).toBeUndefined();
    expect(h.record.folder.place()).toEqual({ step: 'architect', status: 'doing' });
    expect(await noteLogTexts(h.record, 'qa')).not.toContain('final review accepted: leaving auto');
  });

  it('run: a spec runs from the analyst to the post-mortem', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    const result = await h.engine.runUntil('postmortem');
    expect(result).toEqual({ status: 'success' });
    expect(h.record.cards).toEqual(['Analyst', 'Researcher', 'Architect', 'Developer', 'QA', 'Done']);
    expect(h.record.acts).toEqual(['summary deleted', 'postmortem: entry', 'spec committed', 'worktree closed']);
    expect(h.record.folder.place()).toEqual({ step: 'done', status: 'done' });
    expect(h.launches.filter((step) => step.role === 'critic').map((step) => step.noteActor)).toEqual([
      'analyst',
      'researcher',
      'architect',
      'developer',
    ]);
  });

  it('prompt: a hangup at a permission writes the suspend line before the run exits', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    await record.openNote('developer', 'balanced', 'Developer');
    const writeLine = record.noteLog;
    record.noteLog = async (actor, line, recorder) => {
      if (line.startsWith('run suspended')) await new Promise((resolve) => setTimeout(resolve, 100));
      await writeLine(actor, line, recorder);
    };
    const terminal = heldTerminal();
    const h = harness(record, { terminal });
    const gate = permissionGate({ run: h.control, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' });
    const asked = gate('Bash', { command: 'git tag zz-built' }, { signal: new AbortController().signal, toolUseID: 't-1', requestId: 'r-1' });
    await until(() => terminal.shown === 1);
    const atExit: string[] = [];
    await hangupHandler(
      runHangupSteps(h.control, (code) => {
        atExit.push(`exit ${code}`, ...logLines(readFileSync(record.folder.notePath('developer'), 'utf8')).map(lineText));
      }),
    )('SIGHUP');
    expect((await asked)?.behavior).toBe('deny');
    expect(atExit[0]).toBe('exit 1');
    expect(atExit.filter((line) => line.startsWith('run suspended: permission-prompt: Bash: git tag zz-built'))).toHaveLength(1);
    expect((await h.store.latest('ZZ-1'))?.status).toBe('suspended');
  });

  it('run: a kill during a step ends the run as interrupted, not as a failed actor', async () => {
    let fail: (outcome: ActorOutcome) => void = () => {};
    let inWork = false;
    const h = harness(fakeFlowRecord('ZZ-1'), {
      script: async (act) => {
        if (act.step.noteActor === 'analyst' && act.step.step === 'work') {
          await act.log('work started');
          inWork = true;
          return new Promise<ActorOutcome>((resolve) => {
            fail = resolve;
          });
        }
        return undefined;
      },
    });
    await started(h);
    const running = h.engine.runUntil('postmortem');
    await until(() => inWork);
    const exits: number[] = [];
    const hangup = hangupHandler(runHangupSteps(h.control, (code) => exits.push(code)))('SIGTERM');
    fail({ kind: 'failed', sessionId: '', reason: 'Claude Code process exited with code 143' });
    await Promise.all([running, hangup]);
    expect(resultLines('ZZ-1', await running).lines).toEqual(['ZZ-1: interrupted']);
    expect((await h.record.spec()).status).not.toBe('blocked');
    expect((await h.record.specLog()).map(lineText).filter((line) => line.includes('failed'))).toEqual([]);
    expect((await noteLogTexts(h.record, 'analyst')).at(-1)).toBe('run interrupted: SIGTERM');
    expect((await h.store.latest('ZZ-1'))?.status).toBe('interrupted');
    expect(exits).toEqual([1]);
  });

  it('run: the run interrupted line counts as the run own at the resume', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    await h.engine.runUntil('researcher');
    await runHangupSteps(h.control, () => {}).writeInterrupted('SIGTERM');
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
    expect(snapshot.status).toBe('interrupted');
    expect(await resumed(h, snapshot).engine.checkForeign(false)).toBeUndefined();
  });

  const OWN_WRITES: Array<[string, 'append' | 'create' | 'write', (h: Harness) => Promise<unknown>]> = [
    ['note_log', 'append', (h) => mcpNoteLog(h, 'analyst', 'work written')],
    ['the hand-off', 'append', (h) => mcpCall(h, 'analyst', 'write_hand_off', { text: 'the plan so far' })],
    ['the run noteLog', 'append', (h) => h.control.own.noteLog('analyst', 'work written')],
    ['the run bump', 'write', (h) => h.control.own.bump('analyst', 'doing', 'analyst started')],
    ['the run openNote', 'create', (h) => h.control.own.openNote('researcher', 'hard', 'Researcher')],
  ];

  it.each(OWN_WRITES)('run: an own line written through %s is saved before its note write and is the run own at the resume after a kill -9', async (_path, command, write) => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await h.record.openNote('analyst', 'hard', 'Analyst');
    await started(h);
    const held = heldVault(h, command);
    const writing = write(h);
    await held.reached;
    const killed = (await h.store.latest('ZZ-1')) as RunSnapshot;
    held.release(true);
    await writing;
    expect(await resumed(h, killed).engine.checkForeign(false, true)).toBeUndefined();
  });

  it('run: the owner line with the text of an own line killed before its write stays a stop at the resume', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    await h.control.own.openNote('analyst', 'hard', 'Analyst');
    await h.control.save();
    const held = heldVault(h, 'append');
    const writing = mcpNoteLog(h, 'analyst', 'feedback written').catch(() => 'failed');
    await held.reached;
    const killed = (await h.store.latest('ZZ-1')) as RunSnapshot;
    held.release(false);
    await writing;
    await h.record.outsideLog('analyst', 'feedback written');
    expect(await resumed(h, killed).engine.checkForeign(false, true)).toMatchObject({
      status: 'suspended',
      stop: 'foreign-line',
      detail: '1 line(s): analyst: feedback written',
    });
  });

  it('run: a note write that throws leaves no record of its line, in the run or in the store', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    await h.control.own.openNote('analyst', 'hard', 'Analyst');
    await h.control.save();
    const held = heldVault(h, 'append');
    const writing = mcpNoteLog(h, 'analyst', 'feedback written').catch(() => 'failed');
    await held.reached;
    held.release(false);
    await writing;
    const stored = (await h.store.latest('ZZ-1')) as RunSnapshot;
    expect(JSON.stringify([h.control.snapshot.writtenLines, stored.writtenLines])).not.toContain('feedback written');
  });

  it('run: a failed run holds its spec until a resume ends it, as a suspended one does', () => {
    const { claims } = standInRunDeps(scratch());
    const held = (['running', 'suspended', 'interrupted', 'failed', 'success'] as const).map(
      (status) => `${status} ${claims.opening.holds({ ...freshSnapshot('ZZ-1', false), status })}`,
    );
    expect(held).toEqual(['running true', 'suspended true', 'interrupted true', 'failed true', 'success false']);
  });

  it('run: foreign-line', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'), {
      script: async (act) => {
        if (act.step.noteActor === 'analyst' && act.step.step === 'work') {
          await act.log('work started');
          await act.log('work written');
          await act.record.outsideLog('analyst', 'a session wrote this');
          return ended();
        }
        return undefined;
      },
    });
    await started(h);
    const first = await h.engine.runUntil('postmortem');
    expect(first).toMatchObject({ status: 'suspended', stop: 'foreign-line' });
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;

    const refused = resumed(h, snapshot);
    expect(await refused.engine.resume(false)).toMatchObject({ status: 'suspended', stop: 'foreign-line' });

    const accepted = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot);
    expect(await accepted.engine.resume(true)).toBeUndefined();
    expect(await noteLogTexts(h.record, 'analyst')).toContain('owner accepted lines: 1 in analyst');
    expect(await accepted.engine.runUntil('postmortem')).toEqual({ status: 'success' });
  });

  it('stop: foreign-line', async () => {
    const h = harness(fakeFlowRecord('ZZ-1'));
    await started(h);
    await h.control.own.bump('analyst', 'doing', 'analyst started');
    await h.record.openNote('analyst', 'hard', 'Analyst');
    await h.record.outsideLog('analyst', 'the owner wrote this by hand');
    const result = await h.engine.runUntil('postmortem');
    expect(result).toMatchObject({ status: 'suspended', stop: 'foreign-line' });
    expect(await noteLogTexts(h.record, 'analyst')).toContain(
      'run suspended: foreign-line: 2 line(s): analyst: opened | analyst: the owner wrote this by hand',
    );
    expect(h.record.folder.place()).toEqual({ step: 'analyst', status: 'doing' });
    expect(h.record.cards).toEqual([]);
    expect(h.launches).toEqual([]);
  });

  it('limit: the owner\'s extension is the run\'s own line', async () => {
    const terminal = new ScriptedTerminal([{ key: 'more', words: '2' }]);
    let critics = 0;
    const h = harness(fakeFlowRecord('ZZ-1'), {
      terminal,
      script: async (act) => {
        if (act.step.noteActor !== 'analyst') return undefined;
        if (act.step.role === 'critic') {
          critics += 1;
          return ended(`finding ${critics}`);
        }
        if (act.step.step === 'settle' && critics < 3) {
          await act.log(`settled round ${critics}, a new critic is due`);
          return ended();
        }
        return undefined;
      },
    });
    await started(h);
    const result = await h.engine.runUntil('analyst');
    expect(result).toEqual({ status: 'continue' });
    expect(critics).toBe(3);
    expect(terminal.shown).toEqual(['loop limit: analyst critics 2 of 2. What now?']);
    const log = await noteLogTexts(h.record, 'analyst');
    expect(log).toContain('limit extended: critics 2');
    expect(log.filter((line) => line.startsWith('run suspended'))).toEqual([]);
    expect(h.record.folder.place()).toEqual({ step: 'researcher', status: 'doing' });
  });

  it('stop: loop-limit', async () => {
    const terminal = new ScriptedTerminal([{ key: 'stop', words: '' }]);
    const neverSettles: Script = async (act) => {
      if (act.step.noteActor !== 'analyst') return undefined;
      if (act.step.role === 'critic') return ended('finding');
      if (act.step.step === 'settle') {
        await act.log('not settled');
        return ended();
      }
      return undefined;
    };
    const h = harness(fakeFlowRecord('ZZ-1'), { terminal, script: neverSettles });
    await started(h);
    const result = await h.engine.runUntil('postmortem');
    expect(result).toMatchObject({ status: 'suspended', stop: 'loop-limit' });
    expect(h.record.folder.place()).toEqual({ step: 'analyst', status: 'blocked' });
    const log = await noteLogTexts(h.record, 'analyst');
    expect(log.at(-1)).toMatch(/^run suspended: loop-limit: loop limit: analyst critics/);
    const specLog = (await h.record.specLog()).map(lineText);
    expect(specLog.filter((line) => line.startsWith('loop limit'))).toHaveLength(1);

    const again = new ScriptedTerminal([{ key: 'accept', words: 'good enough' }]);
    const next = resumed(h, (await h.store.latest('ZZ-1')) as RunSnapshot, { terminal: again, script: neverSettles });
    expect(await next.engine.resume(false)).toBeUndefined();
    expect(await next.engine.runUntil('analyst')).toEqual({ status: 'continue' });
    expect(again.shown).toHaveLength(1);
    expect(await h.record.noteText('analyst')).toMatch(/## Critique\n[\s\S]*accepted risk: good enough/);
  });

  it('run: a suspend keeps each slice\'s worktree and the resume restarts it', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    record.writeSpecSection('Plan', ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print'].join('\n'));
    let stalls = 0;
    const h = harness(record, {
      script: async (act) => {
        if (act.step.owner === 'S2' && stalls === 0) {
          stalls += 1;
          await act.stop({ stop: 'stalled', detail: 'no output for 30 minutes after Bash: npm test' });
          return ended();
        }
        return undefined;
      },
    });
    await h.record.openNote('developer', 'balanced', 'Developer');
    await started(h);
    const first = await h.engine.runUntil('postmortem');
    expect(first).toMatchObject({ status: 'suspended', stop: 'stalled' });
    const snapshot = (await h.store.latest('ZZ-1')) as RunSnapshot;
    const s1 = snapshot.sessions.S1;
    const s2 = snapshot.sessions.S2;
    expect(s1?.done).toBe(true);
    expect(s2?.done).toBeUndefined();
    expect(s2?.worktree).toBe(h.launches.find((step) => step.owner === 'S2')?.cwd);
    expect(h.ensured.sort()).toEqual(['S1', 'S2']);
    const developerLog = await noteLogTexts(record, 'developer');
    expect(developerLog.filter((line) => line.startsWith('slice started'))).toHaveLength(2);

    const next = resumed(h, snapshot);
    expect(await next.engine.resume(false)).toBeUndefined();
    expect(await next.engine.runUntil('developer')).toEqual({ status: 'continue' });
    const restarted = next.launches.filter((step) => step.role === 'slice');
    expect(restarted).toHaveLength(1);
    expect(restarted[0]).toMatchObject({ owner: 'S2', cwd: s2?.worktree, resumeSession: s2?.sessionId });
    expect(next.ensured).toEqual([]);
  });

  it('slices: after the join the run removes the slice worktrees and names each kept one in the developer note', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    record.writeSpecSection('Plan', ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print'].join('\n'));
    const h = harness(record, { kept: [{ slice: 'S2', path: '/worktrees/zz-1-s2', why: 'uncommitted files' }] });
    await h.record.openNote('developer', 'balanced', 'Developer');
    await started(h);
    expect(await h.engine.runUntil('developer')).toEqual({ status: 'continue' });
    expect(h.joined).toEqual([['S1', 'S2']]);
    const developerLog = await noteLogTexts(record, 'developer');
    expect(developerLog.filter((line) => line.startsWith('slice worktree kept:'))).toEqual(['slice worktree kept: S2: /worktrees/zz-1-s2: uncommitted files']);
    expect(await noteLogTexts(record, 'developer')).not.toContain('foreign-line');
  });

  it('run: two runs on two specs share the store', async () => {
    const folder = scratch();
    const stores = new DatabaseExecutionStores({ url: `file:${join(folder, 'spec-run.db')}`, redactor: new SecretRedactor(), clock: new SystemClock() });
    const store = runStoreOf(stores);
    const { claims } = standInRunDeps(folder);
    const one = fakeFlowRecord('ZZ-1');
    const two = fakeFlowRecord('ZZ-2');
    const claimOne = await claimExecution(claims, store, 'ZZ-1', 'start');
    const claimTwo = await claimExecution(claims, store, 'ZZ-2', 'start');
    expect(claimOne.kind).toBe('claimed');
    expect(claimTwo.kind).toBe('claimed');
    const first = harness(one, { store, snapshot: freshSnapshot('ZZ-1', false) });
    const second = harness(two, { store, snapshot: freshSnapshot('ZZ-2', false) });
    await Promise.all([started(first), started(second)]);
    const results = await Promise.all([first.engine.runUntil('postmortem'), second.engine.runUntil('postmortem')]);
    expect(results).toEqual([{ status: 'success' }, { status: 'success' }]);
    const latest = await Promise.all([store.latest('ZZ-1'), store.latest('ZZ-2')]);
    expect(latest.map((snapshot) => [snapshot?.specId, snapshot?.postmortem])).toEqual([
      ['ZZ-1', 'done'],
      ['ZZ-2', 'done'],
    ]);
    expect((await store.every()).map((snapshot) => snapshot.specId).sort()).toEqual(['ZZ-1', 'ZZ-2']);
    if (claimOne.kind === 'claimed') claimOne.release();
    if (claimTwo.kind === 'claimed') claimTwo.release();
    stores.close();
  });
});

function twoSlices(): FakeFlowRecord {
  const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
  record.writeSpecSection('Plan', ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print'].join('\n'));
  return record;
}

function recorder(): { events: RunEvent[]; applied: (event: RunEvent) => void } {
  const events: RunEvent[] = [];
  return { events, applied: (event) => void events.push(structuredClone(event)) };
}

describe('state events', () => {
  it('recorded events give the snapshot: a stopped run and its resume each save the row that their events fold to', async () => {
    const record = twoSlices();
    await record.openNote('developer', 'balanced', 'Developer');
    const opened = freshSnapshot('ZZ-1', false);
    const first = recorder();
    let stalls = 0;
    const h = harness(record, {
      snapshot: structuredClone(opened),
      applied: first.applied,
      script: async (act) => {
        if (act.step.owner !== 'S2' || stalls > 0) return undefined;
        stalls += 1;
        await act.stop({ stop: 'stalled', detail: 'no output for 30 minutes' });
        return ended();
      },
    });
    await started(h);
    await h.engine.runUntil('postmortem');
    const stopped = await latest(h);
    const second = recorder();
    const next = resumed(h, structuredClone(stopped), { applied: second.applied });

    await next.engine.resume(false);
    const result = await next.engine.runUntil('postmortem');

    expect(result).toEqual({ status: 'success' });
    expect(first.events.reduce(evolve, opened)).toEqual(stopped);
    expect(second.events.reduce(evolve, stopped)).toEqual(await latest(next));
  });

  it('interleaving: two slices whose turns overlap both end done in the saved row, so neither runs again', async () => {
    const record = twoSlices();
    await record.openNote('developer', 'balanced', 'Developer');
    const held: { control?: LocalRunControl; s2DoneDuringS1?: boolean } = {};
    const h = harness(record, {
      script: async (act) => {
        if (act.step.owner === 'S1') held.s2DoneDuringS1 = await until(() => held.control?.snapshot.sessions.S2?.done === true);
        return undefined;
      },
    });
    held.control = h.control;
    await started(h);

    await h.engine.runUntil('developer');

    const row = await latest(h);
    const sliceTurns = h.launches.filter((step) => step.role === 'slice').map((step) => step.owner);
    expect({ sliceTurns, s2DoneDuringS1: held.s2DoneDuringS1, done: [row.sessions.S1?.done, row.sessions.S2?.done] }).toEqual({
      sliceTurns: ['S1', 'S2'],
      s2DoneDuringS1: true,
      done: [true, true],
    });
  });
});
