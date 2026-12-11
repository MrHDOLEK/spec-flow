import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { Mastra } from '@mastra/core';
import { afterEach, describe, expect, it } from 'vitest';
import { ActorProcesses } from '#adapters/coding-agent';
import { LaunchLog } from '#adapters/coding-agent';
import { ended, type Script, ScriptedTerminal, scriptedLaunch } from './actor-script.fixture.ts';
import { type FakeFlowRecord, fakeFlowRecord } from './flow-record.fixture.ts';
import { QUIET_SSH_AGENTS, standInRunDeps } from './run-deps.fixture.ts';
import { localRunHost, type LocalWiring as RunWiring } from '#command-line/start-up';
import { useHost } from '#bridges/workflow-host';
import { specRunWorkflows } from '#command-line/start-up';
import { SecretRedactor } from '#lib/secret-redaction';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import type { RunSnapshot } from '#processes/spec-flow/values';
import type { RunStore } from '#processes/spec-flow/storage';
import { launchedRunners } from './launched-runners.fixture.ts';

const { specRun } = await specRunWorkflows();

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type SpecScripts = Record<string, Script>;

function meetingPoint(count: number): () => Promise<void> {
  let arrived = 0;
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return () => {
    arrived += 1;
    if (arrived >= count) open();
    return opened;
  };
}

class ObservedStore implements RunStore {
  readonly #inner = memoryRunStore();
  onPut: (snapshot: RunSnapshot) => void = () => {};
  beforeLatest: () => Promise<void> = async () => {};

  async latest(specId: string): Promise<RunSnapshot | undefined> {
    await this.beforeLatest();
    return this.#inner.latest(specId);
  }

  async save(snapshot: RunSnapshot): Promise<void> {
    this.onPut(snapshot);
    await this.#inner.save(snapshot);
  }

  every(): Promise<readonly RunSnapshot[]> {
    return this.#inner.every();
  }
}

function inProcessRuns(records: FakeFlowRecord[], store: RunStore, scripts: SpecScripts = {}): { folder: string } {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-two-runs-'));
  folders.push(folder);
  const bySpec = new Map(records.map((record) => [record.folder.spec.id, record]));
  const launchers = new Map(records.map((record) => [record.folder.spec.id, scriptedLaunch(record, [], scripts[record.folder.spec.id])]));
  const wired: RunWiring = {
    ...standInRunDeps(folder),
    store,
    stateFolder: folder,
    terminal: new ScriptedTerminal(),
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
    env: {},
    claudePath: '',
    actorServer: () => ({}) as McpServerConfig,
    permissionMinutes: 10,
    stallMinutes: 30,
    notesBackend: 'obsidian',
    notesFolder: '/notes/Manager',
    vaultName: 'Manager',
    sshAgents: QUIET_SSH_AGENTS,
    progress: () => ({ event: () => {}, hold: () => {}, release: () => {} }),
    today: () => '2026-12-07',
    record: async (specId) => bySpec.get(specId) as FakeFlowRecord,
    runners: launchedRunners((run, step, host) => {
      const launch = launchers.get(run.specId);
      if (!launch) throw new Error(`no record for ${run.specId}`);
      return launch(run, step, host);
    }),
    worktrees: () => ({ ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) }),
    specText: async (facts) => bySpec.get(facts.id)?.specText() ?? '',
  };
  useHost(async () => localRunHost(wired));
  return { folder };
}

const mastra = new Mastra({ workflows: { specRun }, logger: false });

async function runEnd(specId: string): Promise<string> {
  const run = await mastra.getWorkflow('specRun').createRun();
  const result = await run.start({ inputData: { specId, kind: 'start' } });
  const ended = result.status === 'success' ? (result.result as { status?: string; message?: string }) : undefined;
  if (ended?.status === 'refused') return `${specId} refused: ${ended.message}`;
  if (result.status === 'success') return `${specId} ${JSON.stringify(result.result)}`;
  if (result.status === 'failed') return `${specId} refused: ${result.error?.message ?? String(result.error)}`;
  return `${specId} ${result.status}`;
}

function bothAtWorkThen(meet: () => Promise<void>, then: Script = async () => undefined): Script {
  return async (act) => {
    if (act.step.noteActor === 'analyst' && act.step.step === 'work') await meet();
    return then(act);
  };
}

const blocksAtTheArchitect: Script = async (act) => {
  if (act.step.noteActor !== 'architect' || act.step.step !== 'work') return undefined;
  await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
  return ended();
};

function lockOf(folder: string, specId: string): string {
  return join(folder, 'locks', `${specId}.lock`);
}

describe('two runs stay apart', () => {
  it('two specs open at once in one process, and each run keeps its own end, its own row and its own record', async () => {
    const first = fakeFlowRecord('ZZ-1');
    const second = fakeFlowRecord('ZZ-2');
    const store = memoryRunStore();
    const meet = meetingPoint(2);
    inProcessRuns([first, second], store, { 'ZZ-1': bothAtWorkThen(meet, blocksAtTheArchitect), 'ZZ-2': bothAtWorkThen(meet) });

    const ends = await Promise.all([runEnd('ZZ-1'), runEnd('ZZ-2')]);

    expect(ends).toEqual([
      'ZZ-1 {"status":"suspended","stop":"blocks","detail":"the plan needs a decision"}',
      'ZZ-2 {"status":"success"}',
    ]);
    expect([(await store.latest('ZZ-1'))?.status, (await store.latest('ZZ-2'))?.status]).toEqual(['suspended', 'success']);
    expect([first.folder.place(), second.folder.place()]).toEqual([
      { step: 'architect', status: 'blocked' },
      { step: 'done', status: 'done' },
    ]);
  });

  it('two starts of one spec whose status reads land together: one runs to its end and the other is refused', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const store = new ObservedStore();
    const readsTogether = meetingPoint(2);
    store.beforeLatest = readsTogether;
    inProcessRuns([record], store);

    const ends = await Promise.all([runEnd('ZZ-1'), runEnd('ZZ-1')]);

    expect(ends.sort()).toEqual(['ZZ-1 refused: a run for ZZ-1 exists', 'ZZ-1 {"status":"success"}']);
  });

  it('each of two runs saves its last row while it still holds its claim, and gives the claim up after it', async () => {
    const store = new ObservedStore();
    const meet = meetingPoint(2);
    const { folder } = inProcessRuns([fakeFlowRecord('ZZ-1'), fakeFlowRecord('ZZ-2')], store, { 'ZZ-1': bothAtWorkThen(meet), 'ZZ-2': bothAtWorkThen(meet) });
    const lastSave = new Map<string, string>();
    store.onPut = (snapshot) => lastSave.set(snapshot.specId, `${snapshot.status}, claim held: ${existsSync(lockOf(folder, snapshot.specId))}`);

    await Promise.all([runEnd('ZZ-1'), runEnd('ZZ-2')]);

    expect(Object.fromEntries(lastSave)).toEqual({ 'ZZ-1': 'success, claim held: true', 'ZZ-2': 'success, claim held: true' });
    expect([existsSync(lockOf(folder, 'ZZ-1')), existsSync(lockOf(folder, 'ZZ-2'))]).toEqual([false, false]);
  });
});
