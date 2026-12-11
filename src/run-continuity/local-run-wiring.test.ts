import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { Mastra } from '@mastra/core';
import { afterEach, describe, expect, it } from 'vitest';
import { launchedRunners } from './launched-runners.fixture.ts';
import { ActorProcesses } from '#adapters/coding-agent';
import { LaunchLog } from '#adapters/coding-agent';
import { ended, ScriptedTerminal, scriptedLaunch, type Script } from './actor-script.fixture.ts';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { localRunHost, type LocalWiring as RunWiring } from '#command-line/start-up';
import { SESSION_FLOW } from '#processes/spec-flow/values';
import { runRequestSchema, SPEC_RUN_STEPS } from '#processes/spec-flow/api';
import { standInRunDeps } from './run-deps.fixture.ts';
import { runAnswerLine } from '#processes/spec-flow/values';
import { planWorkflow, useHost } from '#bridges/workflow-host';
import { SecretRedactor } from '#lib/secret-redaction';
import { claimExecution, physicalPlan } from '#engine/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import type { RunStore } from '#processes/spec-flow/storage';
import type { RunLaunchPolicy } from '#command-line/start-up';
import type { LaunchStep } from '#command-line/start-up';

const specRun = planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS);

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function wiring(record: FakeFlowRecord, store: RunStore, script?: Script) {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-workflow-'));
  folders.push(folder);
  const launches: LaunchStep[] = [];
  const agentCalls: string[] = [];
  const standIn = standInRunDeps(folder);
  const wired: RunWiring = {
    store,
    claims: standIn.claims,
    stateFolder: folder,
    terminal: new ScriptedTerminal(),
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
    env: {},
    claudePath: '',
    actorServer: () => ({}) as McpServerConfig,
    permissionMinutes: 10,
    stallMinutes: 30,
    taskMinutes: 60,
    notesBackend: 'obsidian',
    notesFolder: '/notes/Manager',
    vaultName: 'Manager',
    languages: { owner: 'en', record: 'en', knowledge: 'en' },
    progress: () => ({ event: () => {}, hold: () => {}, release: () => {} }),
    hosts: () => ({ runOpened: async () => {}, stepStarted: async () => {} }),
    sshAgents: {
      start: async (owner) => {
        agentCalls.push(`start ${owner}`);
        return '';
      },
      stop: async (owner) => {
        agentCalls.push(`stop ${owner}`);
      },
      stopAll: async () => {
        agentCalls.push('stopAll');
      },
      stopStale: async () => {
        agentCalls.push('stopStale');
        return [];
      },
    },
    sshKey: async () => '',
    policy: standIn.policy,
    adapters: standIn.adapters,
    redactor: new SecretRedactor(),
    today: () => '2026-12-03',
    record: async () => record,
    runners: launchedRunners(scriptedLaunch(record, launches, script)),
    worktrees: () => ({ ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) }),
    specText: async () => record.specText(),
  };
  useHost(async () => localRunHost(wired));
  return { folder, launches, agentCalls, wired };
}

function stepIds(steps: Record<string, unknown>): string[] {
  return Object.keys(steps).filter((id) => id !== 'input');
}

const THREE_SLICES = ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print', '', '**S3, the docs**', '', '- [ ] 3. docs'].join('\n');

async function atDeveloper(id: string, agents?: number): Promise<FakeFlowRecord> {
  const record = fakeFlowRecord(id, { step: 'developer', status: 'doing' });
  record.writeSpecSection('Plan', THREE_SLICES);
  await record.folder.openNote('developer');
  if (agents !== undefined) await record.setSection('developer', 'Clarify', runAnswerLine(agents, String(agents), '2026-12-03'));
  return record;
}

function developerRounds(steps: Record<string, unknown>): { rounds: unknown; output: unknown } {
  const developer = steps.developer as { metadata?: { iterationCount?: number }; output?: unknown } | undefined;
  return { rounds: developer?.metadata?.iterationCount, output: developer?.output };
}

async function startWorkflow(inputData: { specId: string; kind?: 'start' | 'resume' }) {
  const mastra = new Mastra({ workflows: { specRun }, logger: false });
  const run = await mastra.getWorkflow('specRun').createRun();
  return run.start({ inputData: { kind: 'start', ...inputData } });
}

function refusalOf(result: Awaited<ReturnType<typeof startWorkflow>>): string {
  const ended = result.status === 'success' ? (result.result as { status?: string; message?: string }) : undefined;
  return ended?.status === 'refused' ? (ended.message ?? '') : result.status;
}

describe('workflow', () => {
  it('run: the workflow specRun has one step per actor and runs a spec to the post-mortem', async () => {
    const record = fakeFlowRecord('ZZ-1');
    wiring(record, memoryRunStore());
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status).toBe('success');
    expect(result.status === 'success' ? result.result : undefined).toEqual({ status: 'success' });
    expect(stepIds(result.steps)).toEqual(['claim', 'analyst', 'researcher', 'architect', 'developer', 'qa', 'close', 'postmortem']);
    expect(record.folder.place()).toEqual({ step: 'done', status: 'done' });
  });

  it('ssh agent: a run stops stale agents when it opens and every agent of its own when it suspends or ends', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const store = memoryRunStore();
    let blocked = false;
    const { agentCalls } = wiring(record, store, async (act) => {
      if (act.step.noteActor === 'architect' && act.step.step === 'work' && !blocked) {
        blocked = true;
        await act.log('work started');
        await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
        return ended();
      }
      return undefined;
    });
    await startWorkflow({ specId: 'ZZ-1' });
    expect(agentCalls).toEqual(['stopStale', 'stopAll']);
    await startWorkflow({ specId: 'ZZ-1', kind: 'resume' });
    expect(agentCalls).toEqual(['stopStale', 'stopAll', 'stopStale', 'stopAll']);
  });

  it("profile: the run hands the wiring's launch policy and SSH key reader to every launch", async () => {
    const record = fakeFlowRecord('ZZ-1');
    const { wired } = wiring(record, memoryRunStore());
    const policy: RunLaunchPolicy = { ...wired.policy, home: '/stand-in-home' };
    wired.policy = policy;
    wired.sshKey = async (name) => `key of ${name}`;
    const scripted = wired.runners;
    const seen: Promise<string>[] = [];
    wired.runners = (launch) => {
      seen.push(launch.run.sshKey('ACTOR_SSH_KEY').then((key) => `${launch.run.policy === policy} ${key}`));
      return scripted(launch);
    };
    await startWorkflow({ specId: 'ZZ-1' });
    expect([...new Set(await Promise.all(seen))]).toEqual(['true key of ACTOR_SSH_KEY']);
  });

  it("places: the run removes its spec's {tmp} folders at its end", async () => {
    const record = fakeFlowRecord('ZZ-1');
    const { wired } = wiring(record, memoryRunStore());
    const removed: string[] = [];
    wired.policy = { ...wired.policy, removeTmp: (specId) => removed.push(specId) };
    await startWorkflow({ specId: 'ZZ-1' });
    expect(removed).toEqual(['ZZ-1']);
  });

  it('vault transfer: a resume on another notes backend than the suspended run is refused', async () => {
    const record = fakeFlowRecord('ZZ-6');
    const store = memoryRunStore();
    let blocked = false;
    const { wired } = wiring(record, store, async (act) => {
      if (act.step.noteActor === 'architect' && act.step.step === 'work' && !blocked) {
        blocked = true;
        await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
        return ended();
      }
      return undefined;
    });
    wired.notesBackend = 'folder';
    await startWorkflow({ specId: 'ZZ-6' });
    expect((await store.latest('ZZ-6'))?.notesBackend).toBe('folder');
    wired.notesBackend = 'obsidian';
    const refused = await startWorkflow({ specId: 'ZZ-6', kind: 'resume' });
    expect(refusalOf(refused)).toBe(
      'ZZ-6: the run was suspended on the folder notes backend, and notes.backend is now obsidian. Set it back with spec-run config set notes.backend folder',
    );
    wired.notesBackend = 'folder';
    const resumed = await startWorkflow({ specId: 'ZZ-6', kind: 'resume' });
    expect(resumed.status === 'success' ? resumed.result : undefined).toEqual({ status: 'success' });
  });

  it('vault transfer: a resume with another notes folder or vault name than the suspended run is refused', async () => {
    const record = fakeFlowRecord('ZZ-7');
    const store = memoryRunStore();
    let blocked = false;
    const { wired } = wiring(record, store, async (act) => {
      if (act.step.noteActor === 'architect' && act.step.step === 'work' && !blocked) {
        blocked = true;
        await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
        return ended();
      }
      return undefined;
    });
    await startWorkflow({ specId: 'ZZ-7' });
    expect(await store.latest('ZZ-7')).toMatchObject({ notesFolder: '/notes/Manager', vaultName: 'Manager' });
    const refusal = async () => {
      const refused = await startWorkflow({ specId: 'ZZ-7', kind: 'resume' });
      return refusalOf(refused);
    };
    wired.notesFolder = '/notes/Other';
    expect(await refusal()).toBe(
      'ZZ-7: the run was suspended with its notes in /notes/Manager, and they are now in /notes/Other. Set notes.folder or SPEC_VAULT_DIR back',
    );
    wired.notesFolder = '/notes/Manager';
    wired.vaultName = 'Other';
    expect(await refusal()).toBe('ZZ-7: the run was suspended on the vault Manager, and the vault is now Other. Set SPEC_VAULT or notes.vault back');
    wired.vaultName = 'Manager';
    const resumed = await startWorkflow({ specId: 'ZZ-7', kind: 'resume' });
    expect(resumed.status === 'success' ? resumed.result : undefined).toEqual({ status: 'success' });
  });

  it('vault transfer: on the folder backend, the refusal of a moved notes folder names notes.folder alone', async () => {
    const store = memoryRunStore();
    let blocked = false;
    const { wired } = wiring(fakeFlowRecord('ZZ-8'), store, async (act) => {
      if (act.step.noteActor === 'architect' && act.step.step === 'work' && !blocked) {
        blocked = true;
        await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
        return ended();
      }
      return undefined;
    });
    wired.notesBackend = 'folder';
    await startWorkflow({ specId: 'ZZ-8' });
    wired.notesFolder = '/notes/Other';

    const refused = await startWorkflow({ specId: 'ZZ-8', kind: 'resume' });

    expect(refusalOf(refused)).toBe('ZZ-8: the run was suspended with its notes in /notes/Manager, and they are now in /notes/Other. Set notes.folder back');
  });

  it('run: a second run of one spec fails with a run for the ID exists', async () => {
    const store = memoryRunStore();
    const { folder, wired } = wiring(fakeFlowRecord('ZZ-1'), store);
    const held = await claimExecution(wired.claims, store, 'ZZ-1', 'start');
    expect(held.kind).toBe('claimed');
    const holder = await import('node:child_process').then(({ spawn }) => spawn('/bin/sleep', ['30'], { stdio: 'ignore' }));
    try {
      await import('node:fs').then(({ writeFileSync }) => writeFileSync(join(folder, 'locks', 'ZZ-1.lock', 'pid'), String(holder.pid)));
      const result = await startWorkflow({ specId: 'ZZ-1' });
      expect(refusalOf(result)).toContain('a run for ZZ-1 exists');
    } finally {
      holder.kill();
    }
  });

  it('progress: a launch that throws after its session started still writes the end line', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const { wired } = wiring(record, memoryRunStore(), async (act) => {
      if (act.step.owner === 'analyst') throw new Error('the launch broke');
      return undefined;
    });
    const shown: string[] = [];
    wired.progress = () => ({ event: (event) => void shown.push(`${event.stage}: ${event.what}`), hold: () => {}, release: () => {} });
    await startWorkflow({ specId: 'ZZ-1' });
    expect(shown.filter((line) => line.startsWith('analyst: started') || line.startsWith('analyst: ended'))).toEqual([
      expect.stringMatching(/^analyst: started: session /),
      'analyst: ended: cost unknown',
    ]);
  });

  it('run: an open that throws leaves no lock', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const { folder } = wiring(record, memoryRunStore());
    record.spec = async () => {
      throw new Error('the vault is closed');
    };
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status).toBe('failed');
    expect(existsSync(join(folder, 'locks', 'ZZ-1.lock'))).toBe(false);
  });

  it('run: a spec whose mode is not run is refused', async () => {
    const record = fakeFlowRecord('ZZ-3', { mode: 'session' });
    wiring(record, memoryRunStore());
    const result = await startWorkflow({ specId: 'ZZ-3' });
    expect(refusalOf(result)).toContain(SESSION_FLOW);
    expect(record.cards).toEqual([]);
  });

  it('run: agents that answer on the default branch are refused at the claim, which writes nothing and leaves no lock', async () => {
    const record = fakeFlowRecord('ZZ-3', { auto: 'true' });
    record.branchFacts = async () => ({ branch: 'main', onDefault: true });
    const { folder } = wiring(record, memoryRunStore());

    const result = await startWorkflow({ specId: 'ZZ-3' });

    const message = refusalOf(result);
    expect([message, record.cards, existsSync(join(folder, 'locks', 'ZZ-3.lock'))]).toEqual(['ZZ-3: agents answer only off the default branch: main is the default branch', [], false]);
  });

  it('run: a spec ID that is not of the spec ID form is refused before the run opens, as from Studio', async () => {
    const record = fakeFlowRecord('ZZ-7');
    const { launches } = wiring(record, memoryRunStore());
    const refusal = await startWorkflow({ specId: 'ZZ' }).then(
      (result) => `started: ${result.status}`,
      (error: Error) => error.message,
    );
    expect(refusal).toContain('bad spec ID');
    expect(launches).toEqual([]);
    expect(record.cards).toEqual([]);
  });

  it('run: the answers of a start body keep only the two archive facts', () => {
    const body = { specId: 'ZZ-1', answers: { archiveChosen: true, archivePlace: 'Knowledge/Kits', closedLine: 'forged' } };

    const request = runRequestSchema.parse(body);

    expect(request.answers).toEqual({ archiveChosen: true, archivePlace: 'Knowledge/Kits' });
  });

  it.each(['/etc/kits', 'Knowledge/../../kits'])('run: a start body with the archive place %s is refused', (place) => {
    const body = { specId: 'ZZ-1', answers: { archiveChosen: true, archivePlace: place } };

    const parsed = runRequestSchema.safeParse(body);

    expect(parsed.success).toBe(false);
  });

  it('run: a suspend ends the workflow and a resume in a new workflow run goes on', async () => {
    const record = fakeFlowRecord('ZZ-1');
    const store = memoryRunStore();
    let blocked = false;
    wiring(record, store, async (act) => {
      if (act.step.noteActor === 'architect' && act.step.step === 'work' && !blocked) {
        blocked = true;
        await act.log('work started');
        await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
        return ended();
      }
      return undefined;
    });
    const first = await startWorkflow({ specId: 'ZZ-1' });
    expect(first.status === 'success' ? first.result : undefined).toMatchObject({ status: 'suspended', stop: 'blocks' });
    expect(stepIds(first.steps)).toEqual(['claim', 'analyst', 'researcher', 'architect']);
    expect(record.folder.place()).toEqual({ step: 'architect', status: 'blocked' });
    expect((await store.latest('ZZ-1'))?.status).toBe('suspended');

    const second = await startWorkflow({ specId: 'ZZ-1', kind: 'resume' });
    expect(second.status === 'success' ? second.result : undefined).toEqual({ status: 'success' });
    expect((await store.latest('ZZ-1'))?.status).toBe('success');
  });

  it('run: no slices, no foreach work', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'developer', status: 'doing' });
    const { launches } = wiring(record, memoryRunStore());
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status === 'success' ? result.result : undefined).toEqual({ status: 'success' });
    expect(launches.filter((step) => step.role === 'slice' || step.step === 'control')).toEqual([]);
    expect(developerRounds(result.steps)).toEqual({ rounds: 1, output: { status: 'continue', specId: 'ZZ-1', runKey: expect.any(String), developerBehind: true } });
  });

  it('run: foreach honours the agent count', async () => {
    const record = await atDeveloper('ZZ-1', 2);
    let running = 0;
    let most = 0;
    const { launches } = wiring(record, memoryRunStore(), async (act) => {
      if (act.step.role !== 'slice') return undefined;
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return ended('slice built');
    });
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status === 'success' ? result.result : undefined).toEqual({ status: 'success' });
    expect(launches.filter((step) => step.role === 'slice').map((step) => step.owner).sort()).toEqual(['S1', 'S2', 'S3']);
    expect(most).toBe(2);
    expect(developerRounds(result.steps).rounds).toBe(2);
  });

  it('run: a reopened slice runs again', async () => {
    const record = await atDeveloper('ZZ-1');
    let joins = 0;
    const { launches } = wiring(record, memoryRunStore(), async (act) => {
      if (act.step.step !== 'control') return undefined;
      joins += 1;
      return ended(joins === 1 ? 'slice back: S1: the parser drops the last line' : '');
    });
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status === 'success' ? result.result : undefined).toEqual({ status: 'success' });
    const slices = launches.filter((step) => step.role === 'slice').map((step) => step.owner);
    expect(slices.sort()).toEqual(['S1', 'S1', 'S2', 'S3']);
    expect(launches.filter((step) => step.owner === 'S1').at(-1)?.prompt).toContain('The developer sends your slice back: the parser drops the last line');
    expect(joins).toBe(2);
    expect(developerRounds(result.steps).rounds).toBe(3);
  });

  it('run: a suspended slice ends the developer step', async () => {
    const record = await atDeveloper('ZZ-1');
    const { launches } = wiring(record, memoryRunStore(), async (act) => {
      if (act.step.owner !== 'S2') return undefined;
      await act.stop({ stop: 'stalled', detail: 'no output for 30 minutes' });
      return ended();
    });
    const result = await startWorkflow({ specId: 'ZZ-1' });
    expect(result.status === 'success' ? result.result : undefined).toMatchObject({ status: 'suspended', stop: 'stalled' });
    expect(launches.filter((step) => step.step === 'control' || step.noteActor === 'qa')).toEqual([]);
    expect(record.folder.place()).toEqual({ step: 'developer', status: 'blocked' });
    expect(developerRounds(result.steps)).toMatchObject({ rounds: 1, output: { status: 'suspended', stop: 'stalled' } });

    const oneAgent = await atDeveloper('ZZ-2', 1);
    const oneAgentRun = wiring(oneAgent, memoryRunStore(), async (act) => {
      if (act.step.owner !== 'S1') return undefined;
      await act.stop({ stop: 'stalled', detail: 'no output for 30 minutes' });
      return ended();
    });
    const suspended = await startWorkflow({ specId: 'ZZ-2' });
    expect(suspended.status === 'success' ? suspended.result : undefined).toMatchObject({ status: 'suspended', stop: 'stalled' });
    expect(oneAgentRun.launches.filter((step) => step.role === 'slice').map((step) => step.owner)).toEqual(['S1']);

    const failing = await atDeveloper('ZZ-3', 1);
    const failingRun = wiring(failing, memoryRunStore(), async (act) =>
      act.step.owner === 'S1' ? { kind: 'failed', sessionId: '', reason: 'the session crashed' } : undefined,
    );
    const failed = await startWorkflow({ specId: 'ZZ-3' });
    expect(failed.status === 'success' ? failed.result : undefined).toMatchObject({ status: 'failed', reason: 'slice S1 failed: the session crashed' });
    expect(failingRun.launches.filter((step) => step.role === 'slice').map((step) => step.owner)).toEqual(['S1']);
  });

  it('redaction: a slice reason is redacted before the run cuts it', async () => {
    const record = await atDeveloper('ZZ-4', 1);
    const filler = 'x'.repeat(140);
    wiring(record, memoryRunStore(), async (act) =>
      act.step.owner === 'S1' ? { kind: 'failed', sessionId: '', reason: `${filler} ghp_${'A1'.repeat(15)}` } : undefined,
    );
    const failed = await startWorkflow({ specId: 'ZZ-4' });
    expect(failed.status === 'success' ? failed.result : undefined).toMatchObject({ status: 'failed', reason: `slice S1 failed: ${filler} [secret: ghp_]` });
  });
});
