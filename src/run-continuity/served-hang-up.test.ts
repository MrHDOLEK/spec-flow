import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { ActorProcesses } from '../adapters/coding-agent/index.ts';
import { LaunchLog } from '../adapters/coding-agent/index.ts';
import { type Act, scriptedLaunch } from './actor-script.fixture.ts';
import { type FakeFlowRecord, fakeFlowRecord } from './flow-record.fixture.ts';
import { QUIET_SSH_AGENTS, standInRunDeps } from './run-deps.fixture.ts';
import { type HostedRuns, LOCAL_SCOPES, type LocalOpenedRun as OpenedRun, type LocalWiring as RunWiring } from '../command-line/start-up/index.ts';
import { EXIT_WITHIN_MS, ExecutionRegistry, serveHangup } from '../core/process-engine/runtime/index.ts';
import { SystemClock } from '../lib/clock/index.ts';
import { RemoteOwnerTerminal } from '../command-line/run-server-routes/index.ts';
import { hostedWorkflows } from '../bridges/workflow-host/index.ts';
import { startRunServer } from '../command-line/start-up/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { memoryRunStore } from '../processes/spec-flow/storage/run-store.fixture.ts';
import type { RunStore } from '../processes/spec-flow/storage/index.ts';
import { observabilityFileBeside } from '../core/process-engine/values/index.ts';
import { launchedRunners } from '../command-line/start-up/launched-runners.fixture.ts';
import type { ActorOutcome } from '../processes/spec-flow/values/index.ts';
import type { LaunchRun } from '../command-line/start-up/index.ts';

const TOKEN = 'dummy-hang-up-token-7c3e19';
const WORKFLOW = '/api/workflows/specRun';
const SPECS = ['ZZ-1', 'ZZ-2'];

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error('the condition did not hold in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const RUN_END_WAIT_MS = 5_000;

function endedWithin(ended: Promise<unknown>, ms: number): Promise<string> {
  return Promise.race([ended.then(() => 'ended'), new Promise<string>((resolve) => setTimeout(() => resolve('still running'), ms))]);
}

function alive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

type ServedSpecs = {
  folder: string;
  store: RunStore;
  served: HostedRuns;
  children: Map<string, number>;
  start(specId: string): Promise<{ ended: Promise<unknown> }>;
};

function holdsAChild(children: Map<string, number>) {
  return async (act: Act, run: LaunchRun): Promise<ActorOutcome | undefined> => {
    if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
    const options = { command: '/bin/sleep', args: ['30'], cwd: tmpdir(), env: {}, signal: new AbortController().signal };
    const child = run.processes.spawn(options, () => {}, (started) => children.set(run.specId, started.pid));
    await new Promise((resolve) => child.once('exit', resolve));
    return { kind: 'failed', sessionId: '', reason: 'the actor process ended' };
  };
}

async function servedSpecs(): Promise<ServedSpecs> {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-served-hang-up-'));
  const redactor = new SecretRedactor();
  const store = memoryRunStore();
  const children = new Map<string, number>();
  const records = new Map<string, FakeFlowRecord>(SPECS.map((id) => [id, fakeFlowRecord(id)]));
  const runs = new Map<string, LaunchRun>();
  const holds = holdsAChild(children);
  const launchers = new Map([...records].map(([id, record]) => [id, scriptedLaunch(record, [], (act) => holds(act, runs.get(id) as LaunchRun))]));
  const wiring: RunWiring = {
    ...standInRunDeps(folder),
    store,
    stateFolder: folder,
    terminal: { present: false, choose: async () => Promise.reject(new Error('no terminal')), allowOrDeny: async () => 'deny', close: () => {} },
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(folder, 'launch.log'), redactor),
    env: {},
    claudePath: '',
    actorServer: () => ({}) as McpServerConfig,
    permissionMinutes: 10,
    stallMinutes: 30,
    notesBackend: 'obsidian',
    notesFolder: '/notes/Manager',
    vaultName: 'Manager',
    redactor,
    progress: () => ({ event: () => {}, hold: () => {}, release: () => {} }),
    today: () => '2026-12-07',
    record: async (specId) => records.get(specId) as FakeFlowRecord,
    runners: launchedRunners((run, step, host) => {
      runs.set(run.specId, run);
      const launch = launchers.get(run.specId);
      if (!launch) throw new Error(`no record for ${run.specId}`);
      return launch(run, step, host);
    }),
    worktrees: () => ({ ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) }),
    specText: async (facts) => records.get(facts.id)?.specText() ?? '',
  };
  const served = hostedWorkflows({ scopes: LOCAL_SCOPES, registry: new ExecutionRegistry<undefined, OpenedRun>(), humanChannels: (specId) => new RemoteOwnerTerminal({ specId, questionMinutes: 10 }), parts: () => ({ sshAgents: QUIET_SSH_AGENTS, processes: new ActorProcesses() }) });
  const server = await startRunServer({
    token: TOKEN,
    host: '127.0.0.1',
    port: 0,
    storeUrl: `file:${join(folder, 'mastra.db')}`,
    observabilityFile: observabilityFileBeside(`file:${join(folder, 'mastra.db')}`),
    store,
    secretNames: [],
    wiring,
    served,
    redactor,
    home: folder,
    pollMs: 20,
    telemetry: { heartbeatSeconds: 30 },
    secrets: { secret: async () => '' },
  });
  cleanups.push(async () => {
    for (const pid of children.values()) if (alive(pid)) process.kill(pid, 'SIGKILL');
    await server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const post = (path: string, body: unknown) =>
    fetch(`${server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) });
  const start = async (specId: string) => {
    const created = (await (await post(`${WORKFLOW}/create-run`, {})).json()) as { runId: string };
    return { ended: post(`${WORKFLOW}/start-async?runId=${created.runId}`, { inputData: { specId, kind: 'start' } }).then((response) => response.json()) };
  };
  return { folder, store, served, children, start };
}

describe('served hang-up', () => {
  it('a SIGTERM to the server ends the children of every run, stores each run as interrupted, frees each spec and exits 0 within the bound', async () => {
    const h = await servedSpecs();
    const started = await Promise.all(SPECS.map((specId) => h.start(specId)));
    await until(() => SPECS.every((specId) => alive(h.children.get(specId) ?? 0)));
    const exits: number[] = [];
    const began = Date.now();

    await serveHangup(
      () => h.served.hangups(),
      (code) => void exits.push(code),
      new SystemClock(),
    )('SIGTERM');
    const tookMs = Date.now() - began;
    const runEnds = await Promise.all(started.map((run) => endedWithin(run.ended, RUN_END_WAIT_MS)));

    expect(exits).toEqual([0]);
    expect(tookMs).toBeLessThan(EXIT_WITHIN_MS);
    expect(runEnds).toEqual(['ended', 'ended']);
    expect(SPECS.map((specId) => alive(h.children.get(specId) ?? 0))).toEqual([false, false]);
    expect(await Promise.all(SPECS.map(async (specId) => (await h.store.latest(specId))?.status))).toEqual(['interrupted', 'interrupted']);
    expect(SPECS.map((specId) => existsSync(join(h.folder, 'locks', `${specId}.lock`)))).toEqual([false, false]);
  });
});
