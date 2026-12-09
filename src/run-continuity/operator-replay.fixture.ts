import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { vi } from 'vitest';
import { ActorProcesses, LaunchLog } from '../adapters/coding-agent/index.ts';
import { AgentTurn, DecidedLoop, HumanGate, ParallelSteps, RoutedSteps, SecondOpinion, TaskStep } from '../core/process-engine/operators/index.ts';
import { ExecutionScope } from '../core/process-engine/runtime/index.ts';
import type { RunStep } from '../processes/spec-flow/values/index.ts';
import { installPath } from '../lib/install-root/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import type { ChosenAnswer, PermissionAnswer } from '../core/process-engine/values/index.ts';
import { MemoryRecordLocks } from '../processes/spec-flow/io/record-locks.fixture.ts';
import { ACTORS, type RunSnapshot } from '../processes/spec-flow/values/index.ts';
import { type Script, ScriptedTerminal, scriptedLaunch } from './actor-script.fixture.ts';
import { type FakeFlowRecord, fakeFlowRecord } from './flow-record.fixture.ts';
import { type LocalRunEngine, localRunControl } from '../command-line/start-up/index.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { SpecRunEngine } from '../processes/spec-flow/operators/index.ts';
import type { EngineResult } from '../core/process-engine/api/index.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';
import type { RunStore } from '../processes/spec-flow/storage/index.ts';
import { memoryRunStore } from '../processes/spec-flow/storage/run-store.fixture.ts';
import { launchedRunners } from '../command-line/start-up/launched-runners.fixture.ts';
import type { LaunchStep } from '../command-line/start-up/index.ts';

const REPLAY_SPEC = 'ZZ-1';

const REPLAY_ROW = `${REPLAY_SPEC}-replay`;
const SHADOW_TEXT_LIMIT = 300;
const TIME = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?Z?)?/g;
const SESSION = /session-[A-Za-z0-9-]+-\d+/g;
const OWN_PROCESS_ID = `\\"pid\\":${process.pid}`;
const RECORDED_PROCESS_ID = '\\"pid\\":<pid>';

export type ReplayCall = {
  readonly kind: 'start' | 'resume';
  readonly last: RunStep;
  readonly answers?: readonly Omit<ChosenAnswer, 'id'>[];
  readonly acceptLines?: boolean;
  readonly away?: boolean;
  readonly words?: readonly string[];
  readonly permissions?: readonly PermissionAnswer[];
};

export type ReplayScenario = {
  readonly name: string;
  readonly spec?: Record<string, string>;
  readonly plan?: string;
  readonly auto?: boolean;
  readonly autonomy?: string;
  readonly notes?: (record: FakeFlowRecord) => Promise<void>;
  readonly script?: () => Script;
  readonly calls: readonly ReplayCall[];
  readonly gates?: readonly string[];
};

const TRACE_KINDS = ['launches', 'shown', 'rows', 'ends', 'worktrees', 'acts', 'cards', 'decisions', 'documents', 'order'] as const;

type TraceKind = (typeof TRACE_KINDS)[number];

type EventKind = Exclude<TraceKind, 'documents' | 'order'>;

const OPERATOR_PASSES = {
  RoutedSteps: () => vi.spyOn(RoutedSteps.prototype, 'steps'),
  DecidedLoop: () => vi.spyOn(DecidedLoop.prototype, 'loop'),
  AgentTurn: () => vi.spyOn(AgentTurn.prototype, 'take'),
  SecondOpinion: () => vi.spyOn(SecondOpinion.prototype, 'opinion'),
  TaskStep: () => vi.spyOn(TaskStep.prototype, 'run'),
  ParallelSteps: () => vi.spyOn(ParallelSteps.prototype, 'steps'),
  HumanGate: () => vi.spyOn(HumanGate.prototype, 'pass'),
} as const;

export type OperatorName = keyof typeof OPERATOR_PASSES;

export type ReplayTrace = {
  readonly lines: Readonly<Record<TraceKind, readonly string[]>>;
  readonly operatorPasses: Readonly<Partial<Record<OperatorName, number>>>;
  readonly gatePasses: Readonly<Record<string, number>>;
  readonly gatesToPass: readonly string[];
};

export type RecordedTrace = Pick<ReplayTrace, 'lines' | 'operatorPasses'>;

type StoredTrace = {
  readonly lines: Readonly<Record<EventKind | 'documents', readonly string[]>> & { readonly order: readonly EventKind[] };
  readonly operatorPasses: Readonly<Partial<Record<OperatorName, number>>>;
};

type Trail = Record<TraceKind, string[]>;

function emptyTrail(): Trail {
  return { launches: [], shown: [], rows: [], ends: [], worktrees: [], acts: [], cards: [], decisions: [], documents: [], order: [] };
}

function traced(trail: Trail, kind: EventKind, line: string): void {
  trail[kind].push(line);
  trail.order.push(`${kind} ${line}`);
}

function heard<T>(trail: Trail, kind: EventKind, list: T[], line: (item: T) => string): void {
  const push = list.push.bind(list);
  list.push = (...items: T[]) => {
    for (const item of items) traced(trail, kind, line(item));
    return push(...items);
  };
}

class ReplayTerminal extends ScriptedTerminal {
  readonly #words: string[];
  readonly #permissions: PermissionAnswer[];

  constructor(call: ReplayCall) {
    super([...(call.answers ?? [])], call.away !== true);
    this.#words = [...(call.words ?? [])];
    this.#permissions = [...(call.permissions ?? [])];
  }

  async words(): Promise<string> {
    return this.#words.shift() ?? '';
  }

  override async allowOrDeny(): Promise<PermissionAnswer> {
    return this.#permissions.shift() ?? 'allow';
  }
}

function tracedStore(saved: (row: string) => void): RunStore {
  const store = memoryRunStore();
  return {
    latest: (specId) => store.latest(specId),
    every: () => store.every(),
    save: async (snapshot) => {
      saved(JSON.stringify(snapshot));
      await store.save(snapshot);
    },
  };
}

function placesOf(folders: readonly string[]): readonly [string, string][] {
  return folders.flatMap((folder, index) => [folder, realpathSync(folder)].map((form) => [form, `<folder ${index}>`] as [string, string]));
}

function normalised(trail: Trail, folders: readonly string[]): Trail {
  let text = JSON.stringify(trail);
  for (const [form, mark] of [...placesOf(folders)].sort(([a], [b]) => b.length - a.length)) text = text.split(form).join(mark);
  const sessions = new Map<string, string>();
  text = text.split(OWN_PROCESS_ID).join(RECORDED_PROCESS_ID).replace(TIME, '<time>').replace(SESSION, (session) => {
    if (!sessions.has(session)) sessions.set(session, `<session ${sessions.size + 1}>`);
    return sessions.get(session) ?? session;
  });
  return JSON.parse(text) as Trail;
}

function startSnapshot(scenario: ReplayScenario): RunSnapshot {
  const snapshot = freshSnapshot(REPLAY_SPEC, scenario.auto ?? false, REPLAY_ROW);
  return scenario.autonomy === undefined ? snapshot : { ...snapshot, autonomy: scenario.autonomy };
}

async function documentsOf(record: FakeFlowRecord): Promise<string[]> {
  const notes = await Promise.all(ACTORS.map(async (actor) => `${actor}:\n${(await record.noteText(actor)) ?? '(none)'}`));
  return [...notes, record.specText()];
}

async function playedCall(engine: LocalRunEngine, call: ReplayCall): Promise<EngineResult> {
  if (call.kind === 'start') {
    await engine.baseline();
    return engine.runUntil(call.last);
  }
  return (await engine.resume(call.acceptLines ?? false)) ?? (await engine.runUntil(call.last));
}

async function playedCalls(scenario: ReplayScenario, record: FakeFlowRecord, folder: string, trail: Trail): Promise<void> {
  const store = tracedStore((row) => traced(trail, 'rows', row));
  const launches: LaunchStep[] = [];
  heard(trail, 'launches', launches, (step) => JSON.stringify(step));
  const launch = scriptedLaunch(record, launches, scenario.script?.());
  for (const call of scenario.calls) {
    const terminal = new ReplayTerminal(call);
    heard(trail, 'shown', terminal.shown, (text) => text);
    const snapshot = call.kind === 'start' ? startSnapshot(scenario) : await store.latest(REPLAY_SPEC);
    if (snapshot === undefined) throw new Error(`${scenario.name}: a resume with no saved row`);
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
      },
      new ExecutionScope(snapshot, (state) => store.save(state)),
    );
    const engine = new SpecRunEngine({
      control,
      specText: async () => record.specText(),
      worktrees: {
        ensure: async (slice) => {
          traced(trail, 'worktrees', `ensure ${slice}`);
          return join(folder, `worktree-${slice}`);
        },
        removeJoined: async (slices) => {
          traced(trail, 'worktrees', `remove ${slices.join(' ')}`);
          return { removed: slices, kept: [] };
        },
      },
      runners: launchedRunners(launch),
    });
    traced(trail, 'ends', JSON.stringify(await playedCall(engine, call)));
  }
}

function heardRecord(trail: Trail, record: FakeFlowRecord): void {
  heard(trail, 'acts', record.acts, (act) => act);
  heard(trail, 'cards', record.cards, (column) => column);
  heard(trail, 'decisions', record.decisions, (line) => line);
}

export async function replayTrace(scenario: ReplayScenario, watched: readonly OperatorName[]): Promise<ReplayTrace> {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-replay-'));
  const record = fakeFlowRecord(REPLAY_SPEC, scenario.spec, new MemoryRecordLocks());
  const passes = watched.map((operator) => [operator, OPERATOR_PASSES[operator]()] as const);
  try {
    const trail = emptyTrail();
    heardRecord(trail, record);
    if (scenario.plan !== undefined) record.writeSpecSection('Plan', scenario.plan);
    await scenario.notes?.(record);
    await playedCalls(scenario, record, folder, trail);
    trail.documents.push(...(await documentsOf(record)));
    const operatorPasses = Object.fromEntries(passes.map(([operator, spy]) => [operator, spy.mock.calls.length]));
    const gatePasses = gatePassesOf(passes.flatMap(([operator, spy]): unknown[] => (operator === 'HumanGate' ? [...spy.mock.contexts] : [])));
    const gatesToPass = watched.includes('HumanGate') ? (scenario.gates ?? []) : [];
    return { lines: normalised(trail, [folder, record.folder.folder]), operatorPasses, gatePasses, gatesToPass };
  } finally {
    for (const [, spy] of passes) spy.mockRestore();
    rmSync(folder, { recursive: true, force: true });
    rmSync(record.folder.folder, { recursive: true, force: true });
  }
}

function orderOf(lines: StoredTrace['lines']): string[] {
  const taken: Partial<Record<EventKind, number>> = {};
  return lines.order.map((kind) => {
    const index = taken[kind] ?? 0;
    taken[kind] = index + 1;
    return `${kind} ${lines[kind][index]}`;
  });
}

export function recordedTraces(): (scenario: ReplayScenario) => RecordedTrace {
  const stored = JSON.parse(gunzipSync(readFileSync(installPath('src', 'run-continuity', 'operator-traces.json.gz'))).toString('utf8')) as Record<string, StoredTrace>;
  return (scenario) => {
    const trace = stored[scenario.name];
    if (trace === undefined) throw new Error(`no recorded trace for ${scenario.name}`);
    return { lines: { ...trace.lines, order: orderOf(trace.lines) }, operatorPasses: trace.operatorPasses };
  };
}

function gatePassesOf(contexts: readonly unknown[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const context of contexts) if (context instanceof HumanGate) counts[context.name] = (counts[context.name] ?? 0) + 1;
  return counts;
}

function cut(text: string | undefined): string {
  if (text === undefined) return '(none)';
  return text.length > SHADOW_TEXT_LIMIT ? `${text.slice(0, SHADOW_TEXT_LIMIT)}…` : text;
}

export function shadowLog(recorded: RecordedTrace, replayed: ReplayTrace): string[] {
  const watched = Object.keys(replayed.operatorPasses) as OperatorName[];
  const passes = watched.flatMap((operator) => [
    ...((recorded.operatorPasses[operator] ?? 0) === 0 ? [] : [`the recording ran ${recorded.operatorPasses[operator]} ${operator} passes`]),
    ...((replayed.operatorPasses[operator] ?? 0) > 0 ? [] : [`the replay ran no ${operator} pass`]),
  ]);
  const gates = replayed.gatesToPass.filter((name) => (replayed.gatePasses[name] ?? 0) === 0).map((name) => `the replay ran no HumanGate pass named ${name}`);
  const departures = TRACE_KINDS.flatMap((kind) => {
    const before = recorded.lines[kind];
    const after = replayed.lines[kind];
    return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => index)
      .filter((index) => before[index] !== after[index])
      .map((index) => `${kind} ${index}: recorded ${cut(before[index])}; replayed ${cut(after[index])}`);
  });
  return [...passes, ...gates, ...departures];
}
