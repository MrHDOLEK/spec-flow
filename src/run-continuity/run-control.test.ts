import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { askPermission } from '#engine/operators';
import { ownerPermissionHost } from '#processes/spec-flow/io';
import { ActorProcesses, LaunchLog, StallTimer } from '#adapters/coding-agent';
import { OWNER_TOLD, OWNER_TOLD_DELIVERED, type RunSnapshot } from '#processes/spec-flow/values';
import type { ProgressEvent, TranscriptEvent } from '#engine/values';
import type { HumanChannel, HumanControls, ProgressSink } from '#engine/io';
import { ownerCommand } from '#processes/spec-flow/operators';
import type { StepPlace, TerminalHosts } from '#adapters/terminal-panels';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { type LocalRunControl, type LocalRunDeps, localRunControl } from '#command-line/start-up';
import { standInRunDeps } from './run-deps.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { type Clock, SystemClock } from '#lib/clock';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

class SeenProgress implements ProgressSink {
  readonly events: ProgressEvent[] = [];
  readonly shown: string[] = [];
  held = 0;
  event(progress: ProgressEvent): void {
    this.events.push(progress);
    if (this.held === 0) this.shown.push(progress.what);
  }
  hold(): void {
    this.held += 1;
  }
  release(): void {
    this.held -= 1;
  }
}

class SeenHosts implements TerminalHosts {
  readonly calls: string[] = [];
  async runOpened(specId: string): Promise<void> {
    this.calls.push(`opened ${specId}`);
  }
  async stepStarted(place: StepPlace): Promise<void> {
    this.calls.push(`step ${place.specId} ${place.actor} ${place.step}`);
  }
}

function readClock(now: () => Date): Clock {
  const system = new SystemClock();
  return { now: () => now().getTime(), after: (ms, signal) => system.after(ms, signal) };
}

type Built = {
  control: LocalRunControl;
  record: FakeFlowRecord;
  progress: SeenProgress;
  hosts: SeenHosts;
  printed: string[];
  heldAtPrompt: number[];
  idle: { line?: (line: string) => void };
};

function build(options: { record?: FakeFlowRecord; snapshot?: RunSnapshot; now?: () => Date; extra?: Partial<LocalRunDeps> } = {}): Built {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-control-'));
  folders.push(folder);
  const record = options.record ?? fakeFlowRecord('ZZ-4');
  folders.push(record.folder.folder);
  const progress = new SeenProgress();
  const hosts = new SeenHosts();
  const printed: string[] = [];
  const idle: { line?: (line: string) => void } = {};
  const heldAtPrompt: number[] = [];
  const terminal: HumanChannel = {
    present: true,
    choose: async (question) => {
      heldAtPrompt.push(progress.held);
      return { id: question.id, key: 'A', words: 'yes' };
    },
    allowOrDeny: async () => {
      heldAtPrompt.push(progress.held);
      return 'allow';
    },
    close: () => {},
    listen: (line) => {
      idle.line = line;
    },
    print: (line) => printed.push(line),
  };
  const control = localRunControl(
    {
      record,
      store: memoryRunStore(),
      terminal,
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 15,
      today: () => '2026-12-05',
      ...standInRunDeps(folder),
      progress,
      hosts: () => hosts,
      ...(options.now ? { clock: readClock(options.now) } : {}),
      ...options.extra,
    },
    options.snapshot ?? freshSnapshot('ZZ-4', false),
  );
  return { control, record, progress, hosts, printed, heldAtPrompt, idle };
}

function startStep(control: LocalRunControl, owner: string, noteActor: string, step: string, role = 'actor'): void {
  control.apply({ kind: 'fields-set', fields: { step } });
  control.apply({ kind: 'entry-set', field: 'sessions', key: owner, entry: { role, noteActor, sessionId: '' } });
}

const TOOL_CALL = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.md' } }] } };
const RESULT = { type: 'result', total_cost_usd: 0.25 };

const CONTROL_CHARACTER = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`);

describe('run control', () => {
  it('redaction: a permission prompt asked through the gate reaches the terminal and the store redacted', async () => {
    const esc = String.fromCharCode(0x1b);
    const bell = String.fromCharCode(0x07);
    const secret = 'dummyvalue0123456789abcdef';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    const store = memoryRunStore();
    const shown: string[] = [];
    let control: LocalRunControl | undefined;
    const terminal: HumanChannel = {
      present: true,
      choose: async (question) => ({ id: question.id, key: 'A', words: '' }),
      allowOrDeny: async (permission) => {
        shown.push(permission.title, permission.inputText);
        await control?.suspend('developer', { stop: 'permission-prompt', detail: `Bash: echo ${secret}${esc}[31m` });
        return 'allow';
      },
      close: () => {},
    };
    control = build({ extra: { redactor, store, terminal } }).control;
    const gate = { queue: control.queue, redactor, noteLog: async () => {}, suspend: async () => {}, takeGrant: () => false };
    await askPermission(ownerPermissionHost({ run: gate, owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' }), {
      tool: 'Bash',
      input: { command: `echo ${secret} ${esc}[31m red` },
      title: `Claude wants ${esc}]52;c;eA==${bell} ${secret}`,
    });
    const saved = await store.latest('ZZ-4');
    const texts = [...shown, saved?.stopDetail ?? '', ...(saved?.queue ?? []).map((prompt) => (prompt.kind === 'permission' ? `${prompt.title} ${prompt.detail}` : ''))];
    expect(texts).toHaveLength(4);
    for (const text of texts) {
      expect(text).toContain('[secret: DUMMY]');
      expect(text).not.toContain(secret.slice(0, 12));
      expect(text).not.toMatch(CONTROL_CHARACTER);
    }
  });

  it('hosts: a host warning goes through the progress printer, held while a prompt shows', async () => {
    const hostsWithWarning: LocalRunDeps['hosts'] = (warn) => ({
      runOpened: async () => {},
      stepStarted: async () => warn('hc not reached: exit 3'),
    });
    const { control, progress, printed } = build({ extra: { hosts: hostsWithWarning } });
    startStep(control, 'analyst', 'analyst', 'work');
    progress.hold();
    control.sessionStarted('analyst', 's-1');
    await control.settled();
    expect(progress.events.map((event) => event.what)).toContain('hc not reached: exit 3');
    expect(progress.shown).not.toContain('hc not reached: exit 3');
    expect(printed).toEqual([]);
  });

  it('progress: the run sends a line for each note line, start, tool call and end', async () => {
    const { control, record, progress } = build();
    await record.folder.openNote('researcher');
    startStep(control, 'researcher', 'researcher', 'work');
    control.sessionStarted('researcher', 's-1');
    control.machine.observeStream('researcher', TOOL_CALL);
    await control.own.noteLog('researcher', 'work written');
    control.machine.observeStream('researcher', RESULT);
    await control.settled();
    expect(progress.events.map((event) => `${event.stage} ${event.step}: ${event.what}`)).toEqual([
      'researcher work: started: session s-1',
      'researcher work: tool: Read {"file_path":"a.md"}',
      'researcher work: log: work written',
      'researcher work: ended: cost $0.25',
    ]);
    expect(progress.events.every((event) => event.subject === 'ZZ-4')).toBe(true);
  });

  it('progress: a slice line names the developer and the slice', async () => {
    const { control, progress } = build();
    startStep(control, 'S7', 'developer', 'slice', 'slice');
    control.machine.observeStream('S7', TOOL_CALL);
    expect(progress.events[0]).toMatchObject({ stage: 'developer', lane: 'S7', step: 'slice' });
  });

  it('transcript: the stream goes to a terminal that shows a transcript, under the owner of its progress lines', () => {
    const shown: TranscriptEvent[] = [];
    const terminal: HumanChannel = {
      present: true,
      choose: async (question) => ({ id: question.id, key: 'A', words: '' }),
      allowOrDeny: async () => 'allow',
      close: () => {},
      transcript: (event) => shown.push(event),
    };
    const { control, progress } = build({ extra: { terminal } });
    startStep(control, 'S7', 'developer', 'slice', 'slice');
    startStep(control, 'analyst-critic', 'analyst', 'critique', 'critic');
    const delta = { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Rea' } }, parent_tool_use_id: null };
    control.machine.observeStream('S7', delta);
    control.machine.observeStream('S7', TOOL_CALL);
    control.machine.observeStream('analyst-critic', { type: 'assistant', message: { content: [{ type: 'text', text: 'A finding.' }] } });
    expect(shown).toEqual([
      { kind: 'text-delta', agentKey: 'S7', delta: 'Rea' },
      { kind: 'tool-call', agentKey: 'S7', id: '', name: 'Read', shortForm: 'a.md' },
      { kind: 'text', agentKey: 'analyst', text: 'A finding.' },
    ]);
    expect(progress.events.map((event) => event.what)).toEqual(['tool: Read {"file_path":"a.md"}', 'text: A finding.']);
  });

  it('progress: lines wait while a prompt shows', async () => {
    const { control, record, progress, heldAtPrompt } = build();
    await record.folder.openNote('analyst');
    await record.setSection('analyst', 'Clarify', '### Q1 — Which?\n\n**Answer:** —');
    const asked = await control.askOwner({ owner: 'analyst', sessionId: 's-1' }, 'analyst', [
      { id: 'Q1', options: [{ key: 'A', label: 'one' }], recommended: 'A' },
    ]);
    expect(asked.kind).toBe('answered');
    await control.promptQueue.askPermission({ owner: 'developer', sessionId: 's-2' }, { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' });
    expect(heldAtPrompt).toEqual([1, 1]);
    expect(progress.held).toBe(0);
  });

  it('words: status lists the actor, the step, the last tool call, the processes, the stall time left and the cost', async () => {
    let now = new Date(2026, 11, 5, 10, 0, 0);
    const { control, record, idle, printed } = build({ now: () => now });
    await record.folder.openNote('researcher');
    startStep(control, 'researcher', 'researcher', 'work');
    control.apply({ kind: 'fields-set', fields: { actor: 'researcher' } });
    const timer = new StallTimer(15, () => {}, new SecretRedactor(), 60, () => now.getTime());
    control.machine.stallTimers.set('researcher', timer);
    timer.start();
    control.sessionStarted('researcher', 's-1');
    now = new Date(2026, 11, 5, 10, 1, 0);
    timer.touch('Read');
    control.machine.observeStream('researcher', TOOL_CALL);
    control.machine.observeStream('researcher', RESULT);
    now = new Date(2026, 11, 5, 10, 3, 30);
    const lines = control.statusLines();
    timer.stop();
    expect(lines[0] ?? '').toMatch(/^ZZ-4 running, actor researcher, step work/);
    expect(lines).toContain('researcher (actor, note researcher): session s-1, up 3m 30s, last tool Read {"file_path":"a.md"} 2m 30s ago, stall left 12m 30s');
    expect(lines).toContain('processes: none');
    expect(lines).toContain('API-price estimate so far: $0.25');
    idle.line?.('status');
    await until(() => printed.length > 0);
    expect(printed[0]).toBe(lines[0]);
    expect(control.working()).toEqual(['researcher']);
    expect(control.known()).toEqual(expect.arrayContaining(['analyst', 'researcher', 'developer', 'qa', 'architect']));
  });

  it('words: tell from the terminal writes the note and a start after a suspend delivers it once', async () => {
    const record = fakeFlowRecord('ZZ-4');
    await record.folder.openNote('researcher');
    const first = build({ record });
    startStep(first.control, 'researcher', 'researcher', 'work');
    first.control.machine.stallTimers.set('researcher', new StallTimer(15, () => {}, new SecretRedactor()));
    first.idle.line?.('/tell add the line zz-told to Work');
    await until(() => first.printed.length > 0);
    expect(first.printed).toEqual(['told researcher, waiting for its next tool call']);
    expect(first.progress.events.map((event) => event.what)).toContain('told, waiting: add the line zz-told to Work');
    expect(first.control.inbox.waiting('researcher').map((told) => told.words)).toEqual(['add the line zz-told to Work']);

    const snapshot: RunSnapshot = JSON.parse(JSON.stringify(first.control.snapshot));
    const resumed = build({ record, snapshot });
    resumed.control.sessionStarted('researcher', 's-2');
    await resumed.control.settled();
    const waiting = resumed.control.inbox.waiting('researcher');
    expect(waiting.map((told) => told.words)).toEqual(['add the line zz-told to Work']);
    for (const told of waiting) await resumed.control.inbox.delivered(told);
    const again = build({ record, snapshot });
    again.control.sessionStarted('researcher', 's-3');
    await again.control.settled();
    expect(again.control.inbox.waiting('researcher')).toEqual([]);
    const log = ((await record.noteText('researcher')) ?? '').split('\n').filter((line) => line.includes('owner told'));
    expect(log.map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''))).toEqual([
      `${OWNER_TOLD}add the line zz-told to Work`,
      `${OWNER_TOLD_DELIVERED}${waiting[0]?.hash}`,
    ]);
  });

  it('words: status shows no stall time left while a prompt waits for the actor', async () => {
    const { control, record } = build();
    await record.folder.openNote('researcher');
    startStep(control, 'researcher', 'researcher', 'work');
    const timer = new StallTimer(15, () => {}, new SecretRedactor());
    control.machine.stallTimers.set('researcher', timer);
    timer.start();
    control.sessionStarted('researcher', 's-1');
    expect(control.statusLines().some((line) => line.includes('stall left'))).toBe(true);
    let answer: (value: 'allow') => void = () => {};
    const held: HumanChannel = control.terminal;
    held.allowOrDeny = () => new Promise((resolve) => (answer = resolve));
    const asked = control.promptQueue.askPermission({ owner: 'researcher', sessionId: 's-1' }, { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' });
    expect(control.statusLines().some((line) => line.includes('stall left'))).toBe(false);
    answer('allow');
    await asked;
    expect(control.statusLines().some((line) => line.includes('stall left'))).toBe(true);
    timer.stop();
  });

  it('words: status reads the stall time left from the timer, with its own limit while a background task is open', async () => {
    let now = new Date(2026, 11, 5, 10, 0, 0);
    const { control, record } = build({ now: () => now });
    await record.folder.openNote('developer');
    startStep(control, 'developer', 'developer', 'work');
    const timer = new StallTimer(1, () => {}, new SecretRedactor(), 3, () => now.getTime());
    control.machine.stallTimers.set('developer', timer);
    timer.start();
    control.sessionStarted('developer', 's-1');
    timer.seen({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't-1', task_type: 'local_bash', description: 'sleep' }] });
    now = new Date(2026, 11, 5, 10, 2, 0);
    const line = control.statusLines().find((shown) => shown.startsWith('developer ('));
    timer.stop();
    expect(line).toMatch(/, stall left 1m 0s$/);
    expect(control.statusLines().some((shown) => shown.includes('stall left'))).toBe(false);
  });

  it('words: an actor before the current one is finished', () => {
    const { control } = build();
    control.apply({ kind: 'fields-set', fields: { actor: 'architect' } });
    control.apply({ kind: 'entry-set', field: 'sessions', key: 'S7', entry: { role: 'slice', noteActor: 'developer', sessionId: 's', done: true } });
    expect(control.finished()).toEqual(['analyst', 'researcher', 'S7']);
  });

  it('words: a line that throws prints a warning and the run goes on', async () => {
    const { control, idle, printed } = build();
    control.statusLines = () => {
      throw new Error('no snapshot');
    };
    idle.line?.('status');
    await until(() => printed.length > 0);
    expect(printed).toEqual(['words not handled: no snapshot']);
  });

  it('hosts: the run opens the side block once and labels each step', async () => {
    const { control, hosts, record } = build();
    await record.folder.openNote('developer');
    startStep(control, 'analyst', 'analyst', 'work');
    control.sessionStarted('analyst', 's-1');
    startStep(control, 'analyst', 'analyst', 'clarify');
    control.sessionStarted('analyst', 's-1');
    startStep(control, 'S7', 'developer', 'slice', 'slice');
    control.apply({ kind: 'entry-set', field: 'sessions', key: 'S7', entry: { role: 'slice', noteActor: 'developer', sessionId: 's-2' } });
    control.sessionStarted('S7', 's-2');
    await control.settled();
    expect(hosts.calls).toEqual(['opened ZZ-4', 'step ZZ-4 analyst work', 'step ZZ-4 analyst clarify', 'step ZZ-4 developer slice']);
  });

  it('run control places agent panes one after the other', async () => {
    let releaseFirst = () => {};
    const firstHeld = new Promise<void>((release) => {
      releaseFirst = release;
    });
    const placements: string[] = [];
    const holdingHosts: LocalRunDeps['hosts'] = () => ({
      runOpened: async () => {},
      stepStarted: async () => {},
      agentStarted: async (place) => {
        placements.push(`begin ${place.slice ?? place.actor}`);
        if (placements.length === 1) await firstHeld;
        placements.push(`end ${place.slice ?? place.actor}`);
        return false;
      },
    });
    const { control, record } = build({ extra: { hosts: holdingHosts } });
    await record.folder.openNote('developer');
    startStep(control, 'S1', 'developer', 'slice', 'slice');
    control.apply({ kind: 'entry-set', field: 'sessions', key: 'S1', entry: { role: 'slice', noteActor: 'developer', sessionId: 's-1' } });
    control.apply({ kind: 'entry-set', field: 'sessions', key: 'S2', entry: { role: 'slice', noteActor: 'developer', sessionId: 's-2' } });

    control.sessionStarted('S1', 's-1');
    control.sessionStarted('S2', 's-2');
    await until(() => placements.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    releaseFirst();
    await control.settled();

    expect(placements).toEqual(['begin S1', 'end S1', 'begin S2', 'end S2']);
  });

  it('prompt: owner language reaches ask_owner from the run', async () => {
    const { control, record } = build({ extra: { languages: { owner: 'pl', record: 'en', knowledge: 'en' } } });
    await record.folder.openNote('analyst');
    await record.setSection('analyst', 'Clarify', '### Q1 — Which?\n\n**Answer:** —');
    const result = await control.askOwner({ owner: 'analyst', sessionId: 's-1' }, 'analyst', [
      { id: 'Q1', options: [{ key: 'A', label: 'one' }], recommended: 'A' },
    ]);
    expect(result.kind).toBe('refused');
  });

  it("auto: the run's auto.waitFor decides which question kinds wait for the owner", async () => {
    const { control, record, heldAtPrompt } = build({ snapshot: freshSnapshot('ZZ-4', true), extra: { waitFor: ['naming'] } });
    await record.folder.openNote('analyst');
    await record.setSection('analyst', 'Clarify', '### Q1 — Which name?\n\n**Answer:** —\n\n### Q2 — Which layout?\n\n**Answer:** —');
    const options = [{ key: 'A', label: 'one' }];
    await control.askOwner({ owner: 'analyst', sessionId: 's-1' }, 'analyst', [{ id: 'Q1', options, recommended: 'A', kind: 'naming' }]);
    expect(heldAtPrompt).toHaveLength(1);
    await control.askOwner({ owner: 'analyst', sessionId: 's-1' }, 'analyst', [{ id: 'Q2', options, recommended: 'A', kind: 'design' }]);
    expect(heldAtPrompt).toHaveLength(1);
    expect(await record.noteText('analyst')).toContain('assumed — auto');
  });

  it('words: tell developer while its slices work reaches each slice, and each takes its own copy', async () => {
    const { control, record } = build();
    await record.folder.openNote('developer');
    control.apply({ kind: 'fields-set', fields: { actor: 'developer' } });
    startStep(control, 'S1', 'developer', 'slice', 'slice');
    startStep(control, 'S2', 'developer', 'slice', 'slice');
    control.machine.stallTimers.set('S1', new StallTimer(15, () => {}, new SecretRedactor()));
    control.machine.stallTimers.set('S2', new StallTimer(15, () => {}, new SecretRedactor()));
    expect(await ownerCommand('tell developer use the shared fixture', control)).toEqual(['told S1, S2, waiting for their next tool call']);
    expect(control.inbox.take('S1').map((told) => told.words)).toEqual(['use the shared fixture']);
    expect(control.inbox.take('S2').map((told) => told.words)).toEqual(['use the shared fixture']);
    expect(control.inbox.take('developer')).toEqual([]);
    expect(await record.noteText('developer')).toContain(`${OWNER_TOLD}@S2 use the shared fixture`);
    for (const timer of control.machine.stallTimers.values()) timer.stop();
  });

  it('controls: Shift+Tab cycles the mode up to the highest, writes one progress line per switch, and the terminal shows each mode', () => {
    const modes: string[] = [];
    let controls: HumanControls | undefined;
    const extra: Partial<LocalRunDeps> = { permissions: { start: 'ask', highest: 'boundary' } };
    const { control, progress } = build({ extra });
    const wired = build({
      extra: {
        ...extra,
        terminal: {
          present: true,
          choose: async () => ({ id: '', key: '', words: '' }),
          allowOrDeny: async () => 'allow',
          close: () => {},
          control: (given) => {
            controls = given;
          },
          showMode: (mode) => modes.push(mode),
        },
      },
    });
    expect(control.permissionMode()).toBe('ask');
    const lines = ['mode: auto, from the next actor launch', 'mode: boundary, from the next actor launch', 'mode: ask, from the next actor launch'];
    expect([control.switchMode(), control.switchMode(), control.switchMode()]).toEqual(lines);
    expect(progress.events.map((event) => event.what)).toEqual(lines);
    expect(controls?.switchMode()).toBe('mode: auto, from the next actor launch');
    expect(wired.control.permissionMode()).toBe('auto');
    expect(modes).toEqual(['ask', 'auto']);
    const capped = build({ extra: { permissions: { start: 'auto', highest: 'auto' } } }).control;
    expect(capped.switchMode()).toBe('mode: ask, from the next actor launch');
    expect(capped.switchMode()).toBe('mode: auto, from the next actor launch');
  });

  it('controls: as root, Shift+Tab skips boundary even when it is the highest mode', () => {
    const permissions = { start: 'auto', highest: 'boundary' } as const;
    const root = build({ extra: { permissions, uid: 0 } }).control;
    expect(root.switchMode()).toBe('mode: ask, from the next actor launch');
    expect(root.switchMode()).toBe('mode: auto, from the next actor launch');
    expect(root.switchMode()).toBe('mode: ask, from the next actor launch');
    const user = build({ extra: { permissions, uid: 501 } }).control;
    expect(user.switchMode()).toBe('mode: boundary, from the next actor launch');
  });

  it("controls: an interrupt withdraws the owner's open permission with a deny, so the words prompt comes next", async () => {
    const shown: string[] = [];
    const terminal: HumanChannel = {
      present: true,
      choose: async () => ({ id: '', key: '', words: '' }),
      allowOrDeny: (permission, _minutes, signal) => {
        shown.push(`permission ${permission.inputHash}`);
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
      },
      words: async (owner) => {
        shown.push(`words ${owner}`);
        return 'use the cache';
      },
      close: () => {},
    };
    const { control } = build({ extra: { terminal } });
    startStep(control, 'analyst', 'analyst', 'work');
    control.interrupts.set('analyst', () => {});
    const logged: string[] = [];
    const gate = { queue: control.queue, redactor: control.redactor, noteLog: async (_note: string, line: string) => void logged.push(line), suspend: async () => {}, takeGrant: () => false };
    const asked = askPermission(ownerPermissionHost({ run: gate, owner: 'analyst', noteActor: 'analyst', sessionId: () => 's-1' }), { tool: 'Bash', input: { command: 'git tag zz' }, title: '' });
    await until(() => shown.length === 1);
    expect(control.interrupt('analyst')).toBe('interrupting analyst');
    expect(await asked).toEqual({ kind: 'withdrawn' });
    expect(await control.askWords({ owner: 'analyst', sessionId: 's-1' }, 'analyst')).toEqual({ kind: 'words', words: 'use the cache' });
    expect(shown).toEqual([expect.stringMatching(/^permission /), 'words analyst']);
    expect(control.promptQueue.pending()).toEqual([]);
    expect(logged.at(-1)).toMatch(/^permission withdrawn \w+: the owner interrupted$/);
  });

  it('controls: an interrupt reaches each working launch of the owner the view names, and writes no progress line of its own', () => {
    const { control, progress } = build();
    startStep(control, 'S1', 'developer', 'slice', 'slice');
    startStep(control, 'analyst-critic', 'analyst', 'critique', 'critic');
    const stopped: string[] = [];
    control.interrupts.set('S1', () => stopped.push('S1'));
    control.interrupts.set('analyst-critic', () => stopped.push('analyst-critic'));
    expect(control.interrupt('qa')).toBe('qa is not working now');
    expect(control.interrupt('analyst')).toBe('interrupting analyst-critic');
    expect(control.interrupt('S1')).toBe('interrupting S1');
    expect(stopped).toEqual(['analyst-critic', 'S1']);
    expect(progress.events.filter((event) => event.what.includes('owner interrupted'))).toEqual([]);
  });
});

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
