import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { getOrCreateSpan, SpanType } from '@mastra/core/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askPermission } from '#engine/operators';
import { ownerPermissionHost } from '#processes/spec-flow/io';
import { launchedRunners } from './launched-runners.fixture.ts';
import { ActorProcesses, LaunchLog, StallTimer } from '#adapters/coding-agent';
import { hostMastra } from '#bridges/workflow-host';
import { FIXED_SECRET_NAMES } from '#adapters/secret-store';
import { specRunWorkflows } from '#command-line/start-up';
import { RemoteOwnerTerminal } from '#command-line/run-server-routes';
import { type Act, ended, scriptedLaunch } from './actor-script.fixture.ts';
import { type FakeFlowRecord, fakeFlowRecord } from './flow-record.fixture.ts';
import type { RunSshAgents } from '#processes/spec-flow/io';
import { QUIET_SSH_AGENTS, standInRunDeps } from './run-deps.fixture.ts';
import { type HostedRuns, LOCAL_SCOPES, type LocalOpenedRun as OpenedRun, type LocalWiring as RunWiring } from '#command-line/start-up';
import { ExecutionRegistry, serveHangup } from '#engine/runtime';
import { SystemClock } from '#lib/clock';
import { observabilityFileBeside, type PermissionSettings, subjectTraceMetadata, type ViewEvent } from '#engine/values';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { runStoreOf } from '#processes/spec-flow/dsl';
import type { RunStore } from '#processes/spec-flow/storage';
import type { RunConfiguration } from '#adapters/settings-files';
import { type ActorOutcome, AUTONOMY, logLines, SPEC_TRACE_KEY } from '#processes/spec-flow/values';
import { ProgressPrinter, progressLogPath } from '#adapters/progress-log-file';
import { lastEvents, otlpReceiver } from '#bridges/trace-export/otlp-receiver.fixture.ts';
import { CONTEXT_METRIC } from '#bridges/trace-export';
import { SecretRedactor } from '#lib/secret-redaction';
import type { ViewPrompts } from '#engine/io';
import { attachRun, RunClient } from '#adapters/run-server-client';
import { hostedWorkflows, NONE_OPEN } from '#bridges/workflow-host';
import { SERVER_PATHS, startRunServer } from '#command-line/start-up';
import type { LaunchRun } from '#command-line/start-up';

const TOKEN = 'dummy-serve-token-5f2c81';
const SECRET = 'dummy-secret-value-9a1f44';
const WORKFLOW = '/api/workflows/specRun';
const ESCAPE = String.fromCharCode(0x1b);

type Actor = (act: Act, run: LaunchRun) => Promise<ActorOutcome | undefined>;

type Options = { specs?: string[]; actor?: Actor; questionMinutes?: number; permissionMinutes?: number; telemetry?: RunConfiguration['telemetry']; permissions?: PermissionSettings; uid?: number };

const NO_COLLECTOR: RunConfiguration['telemetry'] = { heartbeatSeconds: 30 };

const NO_SECRETS = { secret: async () => '' };

type Harness = {
  url: string;
  folder: string;
  records: Map<string, FakeFlowRecord>;
  store: RunStore;
  served: HostedRuns;
  agentCalls: string[];
  launched: string[];
  spans(): Promise<string>;
  close(): Promise<void>;
  call(path: string, init?: { method?: string; token?: string; body?: unknown }): Promise<Response>;
};

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function until(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('the condition did not hold in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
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

function recordingAgents(specId: string, calls: string[]): RunSshAgents {
  return { ...QUIET_SSH_AGENTS, stopAll: async () => void calls.push(`stopAll ${specId}`) };
}

async function harness(options: Options = {}): Promise<Harness> {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-serve-'));
  sleepers.clear();
  const redactor = new SecretRedactor();
  redactor.remember('ZZ_SECRET', SECRET);
  const stores = new DatabaseExecutionStores({ url: `file:${join(folder, 'runs.db')}`, redactor, clock: new SystemClock() });
  const store = runStoreOf(stores);
  const records = new Map((options.specs ?? ['ZZ-1', 'ZZ-2']).map((id) => [id, fakeFlowRecord(id)]));
  const runs = new Map<string, LaunchRun>();
  const launchers = new Map(
    [...records].map(([id, record]) => [id, scriptedLaunch(record, [], options.actor ? (act) => options.actor?.(act, runs.get(id) as LaunchRun) ?? Promise.resolve(undefined) : undefined)]),
  );
  const agentCalls: string[] = [];
  const launched: string[] = [];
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
    permissionMinutes: options.permissionMinutes ?? 10,
    permissions: options.permissions,
    uid: options.uid,
    stallMinutes: 30,
    notesBackend: 'obsidian',
    notesFolder: '/notes/Manager',
    vaultName: 'Manager',
    redactor,
    progress: (specId) => new ProgressPrinter({ logPath: progressLogPath(folder, specId), print: () => {}, redactor }),
    today: () => '2026-12-06',
    record: async (specId) => records.get(specId) as FakeFlowRecord,
    runners: launchedRunners((run, step, host) => {
      runs.set(run.specId, run);
      launched.push(`${run.specId} ${step.noteActor}/${step.step}`);
      const launch = launchers.get(run.specId);
      if (!launch) throw new Error(`no record for ${run.specId}`);
      return launch(run, step, host);
    }),
    worktrees: () => ({ ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) }),
    specText: async (facts) => records.get(facts.id)?.specText() ?? '',
  };
  const questionMinutes = options.questionMinutes ?? 10;
  const served = hostedWorkflows({ scopes: LOCAL_SCOPES, registry: new ExecutionRegistry<undefined, OpenedRun>(), humanChannels: (specId) => new RemoteOwnerTerminal({ specId, questionMinutes }), parts: (specId) => ({ sshAgents: recordingAgents(specId, agentCalls), processes: new ActorProcesses() }) });
  const storeUrl = `file:${join(folder, 'mastra.db')}`;
  const server = await startRunServer({
    token: TOKEN,
    host: '127.0.0.1',
    port: 0,
    storeUrl,
    observabilityFile: observabilityFileBeside(storeUrl),
    store,
    secretNames: [],
    wiring,
    served,
    redactor,
    home: folder,
    pollMs: 20,
    telemetry: options.telemetry ?? NO_COLLECTOR,
    secrets: NO_SECRETS,
  });
  let closed: Promise<void> | undefined;
  const close = (): Promise<void> => (closed ??= server.close());
  let closing: Promise<void> | undefined;
  const closeServer = (): Promise<void> => {
    closing ??= (async () => {
      await Promise.allSettled(served.hangups().map((hangup) => hangup('SIGTERM')));
      await close();
    })();
    return closing;
  };
  cleanups.push(async () => {
    await closeServer();
    stores.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const call: Harness['call'] = (path, init = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const token = init.token ?? TOKEN;
    if (token !== '') headers.authorization = `Bearer ${token}`;
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    return fetch(`${server.url}${path}`, { method: init.method ?? 'GET', headers, body });
  };
  const spans = async (): Promise<string> => {
    await closeServer();
    const reader = hostMastra(storeUrl, await specRunWorkflows(), { secretNames: FIXED_SECRET_NAMES, observabilityFile: observabilityFileBeside(storeUrl) });
    try {
      const observability = await reader.getStorage()?.getStore('observability');
      return JSON.stringify((await observability?.listTraces({}))?.spans ?? []);
    } finally {
      await reader.shutdown();
    }
  };
  return { url: server.url, folder, records, store, served, agentCalls, launched, spans, close, call };
}

type StartResult = { status: string; result?: Record<string, unknown>; error?: { message?: string } };

type Started = { runId: string; result: Promise<StartResult> };

async function startSpec(h: Harness, specId: string, kind: 'start' | 'resume' = 'start'): Promise<Started> {
  const created = (await (await h.call(`${WORKFLOW}/create-run`, { method: 'POST', body: {} })).json()) as { runId: string };
  const result = h.call(`${WORKFLOW}/start-async?runId=${created.runId}`, { method: 'POST', body: { inputData: { specId, kind } } }).then((response) => response.json() as Promise<StartResult>)
    .catch((error: unknown): StartResult => ({ status: 'unreachable', error: { message: String(error) } }));
  return { runId: created.runId, result };
}

const sleepers = new Map<string, number>();

const holdsTheStep: Actor = async (act, run) => {
  if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
  await act.log('work started');
  const options = { command: '/bin/sleep', args: ['30'], cwd: tmpdir(), env: {}, signal: new AbortController().signal };
  const child = run.processes.spawn(options, () => {}, (started) => sleepers.set(run.specId, started.pid));
  await new Promise((resolve) => child.once('exit', resolve));
  return { kind: 'failed', sessionId: '', reason: 'the actor process ended' };
};

const watchedStep: Actor = async (act, run) => {
  if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
  const stall = new StallTimer(run.stallMinutes, () => {}, run.redactor);
  run.stallTimers.set(act.step.owner, stall);
  try {
    return await holdsTheStep(act, run);
  } finally {
    stall.stop();
    run.stallTimers.delete(act.step.owner);
  }
};

const QUESTION = { id: 'Q1', options: [{ key: 'A', label: 'one' }], recommended: 'A' };

const resumedPrompts: string[] = [];

const waitsForTheOwner: Actor = async (act, run) => {
  if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
  if (act.step.resumeSession !== undefined) {
    resumedPrompts.push(act.step.prompt);
    return undefined;
  }
  await new Promise<void>((resolve) => run.interrupts?.set(act.step.owner, resolve));
  run.interrupts?.delete(act.step.owner);
  return { kind: 'interrupted', sessionId: '', text: '' };
};

const asksTheOwner: Actor = async (act, run) => {
  if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
  await act.log('work started');
  await act.record.setSection('analyst', 'Clarify', '### Q1 — Which?\n\n**Answer:** —');
  const asked = await act.ask([QUESTION]);
  const suspension = run.suspended();
  if (asked.kind === 'away' && suspension) return { kind: 'suspended', sessionId: '', suspension, text: '' };
  return undefined;
};

const asksForWords: Actor = async (act, run) => {
  if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
  await act.log('work started');
  await act.record.setSection('analyst', 'Clarify', '### D1 — Who reads the report?\n\n**Answer:** —');
  const asked = await act.ask([{ id: 'D1', options: [] }]);
  const suspension = run.suspended();
  if (asked.kind === 'away' && suspension) return { kind: 'suspended', sessionId: '', suspension, text: '' };
  return undefined;
};

const asksPermission =
  (command: string, title = ''): Actor =>
  async (act, run) => {
    if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
    await act.log('work started');
    const answer = await askPermission(ownerPermissionHost({ run, owner: act.step.owner, noteActor: 'analyst', sessionId: () => 's-1' }), { tool: 'Bash', input: { command }, title });
    const suspension = run.suspended();
    if (answer.kind === 'away' && suspension) return { kind: 'suspended', sessionId: '', suspension, text: '' };
    return undefined;
  };

const ANALYST_READINGS: Record<string, number> = { 'ZZ-1': 111_111, 'ZZ-2': 222_222 };

function meteredAnalyst(): Actor {
  const recorded = new Set<string>();
  return async (act, run) => {
    if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
    run.observeMeter?.({ at: new Date(), agentKey: 'analyst', stage: 'analyst', usedTokens: ANALYST_READINGS[run.specId] ?? 0, limitTokens: 500_000, windowTokens: 200_000, atLimit: false });
    recorded.add(run.specId);
    await until(() => recorded.size === Object.keys(ANALYST_READINGS).length);
    const observation = run.observation;
    const agent = getOrCreateSpan({
      type: SpanType.AGENT_RUN,
      name: "agent run: 'spec-run-analyst'",
      entityId: 'spec-run-analyst',
      ...(observation ? { tracingContext: observation.tracingContext, mastra: observation.mastra } : {}),
      tracingOptions: { metadata: subjectTraceMetadata(SPEC_TRACE_KEY, run.specId) },
    });
    agent?.createChildSpan({ type: SpanType.MODEL_GENERATION, name: `llm: ${run.specId}`, attributes: { model: 'opus' } }).end();
    agent?.end();
    return { kind: 'failed', sessionId: '', reason: 'metered' };
  };
}

type StoredSpan = { name: string; spanType: string; attributes?: { contextUsedTokens?: number } };

async function modelReadings(h: Harness): Promise<{ readings: Record<string, number | undefined>; metrics: string }> {
  await h.spans();
  const storeUrl = `file:${join(h.folder, 'mastra.db')}`;
  const reader = hostMastra(storeUrl, await specRunWorkflows(), { secretNames: FIXED_SECRET_NAMES, observabilityFile: observabilityFileBeside(storeUrl) });
  try {
    const observability = await reader.getStorage()?.getStore('observability');
    const roots = (await observability?.listTraces({}))?.spans ?? [];
    const spans = (await Promise.all(roots.map(async (root) => (await observability?.getTrace({ traceId: root.traceId }))?.spans ?? []))).flat() as StoredSpan[];
    const models = spans.filter((span) => span.spanType === SpanType.MODEL_GENERATION);
    const metrics = JSON.stringify(await observability?.listMetrics({ pagination: { page: 0, perPage: 100 } }));
    return { readings: Object.fromEntries(models.map((span) => [span.name.replace('llm: ', ''), span.attributes?.contextUsedTokens])), metrics };
  } finally {
    await reader.shutdown();
  }
}

async function noteLog(h: Harness, specId: string): Promise<string[]> {
  return logLines(await h.records.get(specId)?.noteText('analyst')).map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''));
}

async function prompts(h: Harness, specId: string): Promise<Array<{ id: string; kind: string; minutes?: number }>> {
  return (await (await h.call(`/spec-run/runs/${specId}/prompts`)).json()) as Array<{ id: string; kind: string }>;
}

describe('run server', () => {
  it('serve: the token guards every route but /health, and a host that is not local is refused', async () => {
    const h = await harness({ actor: holdsTheStep });
    expect(await (await h.call('/health', { token: '' })).json()).toEqual({ status: 'ok', runs: 0 });
    const codes: string[] = [];
    for (const path of ['/health', '/spec-run/runs', `${WORKFLOW}/runs`]) {
      for (const token of ['', 'wrong-token', '__proto__', TOKEN]) codes.push(`${path} ${token || 'none'} ${(await h.call(path, { token })).status}`);
    }
    expect(codes).toEqual([
      '/health none 200',
      '/health wrong-token 200',
      '/health __proto__ 200',
      `/health ${TOKEN} 200`,
      '/spec-run/runs none 401',
      '/spec-run/runs wrong-token 401',
      '/spec-run/runs __proto__ 401',
      `/spec-run/runs ${TOKEN} 200`,
      `${WORKFLOW}/runs none 401`,
      `${WORKFLOW}/runs wrong-token 401`,
      `${WORKFLOW}/runs __proto__ 401`,
      `${WORKFLOW}/runs ${TOKEN} 200`,
    ]);
    await startSpec(h, 'ZZ-1');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    const refused: string[] = [];
    for (const token of ['', 'wrong-token', '__proto__']) {
      const start = await h.call(`${WORKFLOW}/start-async?runId=not-a-run`, { method: 'POST', token, body: { inputData: { specId: 'ZZ-1', kind: 'start' } } });
      const badSpec = await h.call(`${WORKFLOW}/start-async?runId=not-a-run`, { method: 'POST', token, body: { inputData: { specId: '../ZZ-1' } } });
      const cancel = await h.call(`${WORKFLOW}/runs/not-a-run/cancel`, { method: 'POST', token, body: {} });
      refused.push(`${token || 'none'} ${start.status} ${badSpec.status} ${cancel.status}`);
    }
    expect(refused).toEqual(['none 401 401 401', 'wrong-token 401 401 401', '__proto__ 401 401 401']);
    expect(alive(sleepers.get('ZZ-1') ?? 0)).toBe(true);
    expect(await noteLog(h, 'ZZ-1')).not.toContain('run interrupted: cancel');
    const wiring = { ...standInRunDeps(h.folder) } as unknown as RunWiring;
    await expect(
      startRunServer({
        token: TOKEN,
        host: '0.0.0.0',
        port: 0,
        storeUrl: `file:${join(h.folder, 'other.db')}`,
        store: h.store,
        secretNames: [],
        wiring,
        served: h.served,
        redactor: new SecretRedactor(),
        home: h.folder,
        telemetry: NO_COLLECTOR,
        secrets: NO_SECRETS,
      }),
    ).rejects.toThrow('serve.host 0.0.0.0 is not local');
  });

  it('serve: an unlisted path gets 403', async () => {
    const h = await harness();
    const before = (await (await h.call(`${WORKFLOW}/runs`)).json()) as { runs: unknown[] };
    const codes: string[] = [];
    for (const path of ['restart', 'time-travel', 'resume', 'runs/some-run/steps/execute']) {
      codes.push(`POST ${path} ${(await h.call(`${WORKFLOW}/${path}`, { method: 'POST', body: { inputData: { specId: 'ZZ-1' } } })).status}`);
    }
    for (const path of ['/api/agents', '/api/auth/me', '/api/observability/traces', '/', '/no-such-path']) codes.push(`GET ${path} ${(await h.call(path)).status}`);
    expect(codes).toEqual([
      'POST restart 403',
      'POST time-travel 403',
      'POST resume 403',
      'POST runs/some-run/steps/execute 403',
      'GET /api/agents 403',
      'GET /api/auth/me 403',
      'GET /api/observability/traces 403',
      'GET / 403',
      'GET /no-such-path 403',
    ]);
    const after = (await (await h.call(`${WORKFLOW}/runs`)).json()) as { runs: unknown[] };
    expect(after.runs.length).toBe(before.runs.length);
  });

  it('serve: a bad spec ID is refused', async () => {
    const h = await harness();
    const created = (await (await h.call(`${WORKFLOW}/create-run`, { method: 'POST', body: {} })).json()) as { runId: string };
    const start = await h.call(`${WORKFLOW}/start-async?runId=${created.runId}`, { method: 'POST', body: { inputData: { specId: '../ZZ-1', kind: 'start' } } });
    expect([start.status, await start.json()]).toEqual([400, { error: 'bad spec ID: ../ZZ-1' }]);
    const prompts = await h.call('/spec-run/runs/zz-1/prompts');
    expect([prompts.status, await prompts.json()]).toEqual([400, { error: 'bad spec ID: zz-1' }]);
    expect(existsSync(join(h.folder, 'locks'))).toBe(false);
  });

  it('serve: two specs at once', async () => {
    const h = await harness({ actor: holdsTheStep });
    await startSpec(h, 'ZZ-1');
    await startSpec(h, 'ZZ-2');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0) && alive(sleepers.get('ZZ-2') ?? 0));
    expect(await (await h.call('/health', { token: '' })).json()).toEqual({ status: 'ok', runs: 2 });
    const rows = (await (await h.call('/spec-run/runs')).json()) as Array<{ specId: string; status: string }>;
    expect(rows.map((row) => `${row.specId} ${row.status}`).sort()).toEqual(['ZZ-1 running', 'ZZ-2 running']);
  });

  it('serve: the same spec twice is refused', async () => {
    const h = await harness({ actor: holdsTheStep });
    await startSpec(h, 'ZZ-1');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    const lock = join(h.folder, 'locks', 'ZZ-1.lock');
    const held = [readFileSync(join(lock, 'pid'), 'utf8'), readFileSync(join(lock, 'owner'), 'utf8')];
    const refusedStart = await startSpec(h, 'ZZ-1');
    const refusedResume = await startSpec(h, 'ZZ-1', 'resume');
    const again = await refusedStart.result;
    const resumed = await refusedResume.result;
    expect([again.status, again.error?.message]).toEqual(['failed', 'a run for ZZ-1 exists']);
    expect([resumed.status, resumed.error?.message]).toEqual(['failed', 'a run for ZZ-1 exists']);
    for (const refused of [refusedStart, refusedResume]) await h.call(`${WORKFLOW}/runs/${refused.runId}/cancel`, { method: 'POST', body: {} });
    expect([readFileSync(join(lock, 'pid'), 'utf8'), readFileSync(join(lock, 'owner'), 'utf8')]).toEqual(held);
    expect(alive(sleepers.get('ZZ-1') ?? 0)).toBe(true);
    expect(await noteLog(h, 'ZZ-1')).not.toContain('run interrupted: cancel');
    expect((await noteLog(h, 'ZZ-1')).filter((line) => line === 'work started')).toEqual(['work started']);
  });

  it('serve: two concurrent start-async calls for one spec open one run, and the refused one does not detach it', async () => {
    const h = await harness({ actor: holdsTheStep, specs: ['ZZ-1'] });
    const starts = await Promise.all([startSpec(h, 'ZZ-1'), startSpec(h, 'ZZ-1')]);
    const refused = await Promise.race(starts.map(async (start) => ({ start, result: await start.result })));
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));

    await h.call(`${WORKFLOW}/runs/${refused.start.runId}/cancel`, { method: 'POST', body: {} });

    const told = (await (await h.call('/spec-run/runs/ZZ-1/lines', { method: 'POST', body: { line: 'still there' } })).json()) as { reply: string };
    const health = await (await h.call('/health', { token: '' })).json();
    expect([refused.result.error?.message, health, told.reply === NONE_OPEN, alive(sleepers.get('ZZ-1') ?? 0)]).toEqual(['a run for ZZ-1 exists', { status: 'ok', runs: 1 }, false, true]);
  });

  it('serve: a second start-async of one workflow run id while the first runs gets 409', async () => {
    const h = await harness({ actor: holdsTheStep, specs: ['ZZ-1'] });
    const first = await startSpec(h, 'ZZ-1');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));

    const second = await h.call(`${WORKFLOW}/start-async?runId=${first.runId}`, { method: 'POST', body: { inputData: { specId: 'ZZ-1', kind: 'start' } } });

    expect([second.status, await second.json()]).toEqual([409, { error: 'this workflow run is already starting' }]);
  });

  it('serve: cancel of one spec leaves the other running', async () => {
    const h = await harness({ actor: holdsTheStep });
    const first = await startSpec(h, 'ZZ-1');
    await startSpec(h, 'ZZ-2');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0) && alive(sleepers.get('ZZ-2') ?? 0));
    expect((await h.call(`${WORKFLOW}/runs/${first.runId}/cancel`, { method: 'POST', body: {} })).status).toBe(200);
    await until(async () => (await noteLog(h, 'ZZ-1')).includes('run interrupted: cancel'));
    await until(() => !alive(sleepers.get('ZZ-1') ?? 0));
    expect(alive(sleepers.get('ZZ-2') ?? 0)).toBe(true);
    expect([...new Set(h.agentCalls)]).toEqual(['stopAll ZZ-1']);
    expect(await noteLog(h, 'ZZ-2')).not.toContain('run interrupted: cancel');
    await until(async () => ((await (await h.call('/health', { token: '' })).json()) as { runs: number }).runs === 1);
  });

  it("attach: a cancelled run ends with the run's own status and reason, not the workflow's", async () => {
    const h = await harness({ actor: holdsTheStep, specs: ['ZZ-1'] });
    const started = await new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }).start({ subject: 'ZZ-1', kind: 'start' });
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    await h.call(`${WORKFLOW}/runs/${started.runId}/cancel`, { method: 'POST', body: {} });
    expect(await started.answer).toEqual({ kind: 'ended', status: 'failed', reason: 'interrupted' });
  });

  it("attach: a run cancelled while its step still runs ends with the run's own status and reason", async () => {
    let endStep: () => void = () => {};
    const stepEnds = new Promise<void>((resolve) => {
      endStep = resolve;
    });
    const actor: Actor = async (act) => {
      if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
      await act.log('work started');
      await stepEnds;
      return { kind: 'failed', sessionId: '', reason: 'the actor process ended' };
    };
    const h = await harness({ actor, specs: ['ZZ-1'] });
    const started = await new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }).start({ subject: 'ZZ-1', kind: 'start' });
    await until(async () => (await noteLog(h, 'ZZ-1')).includes('work started'));
    expect((await h.call(`${WORKFLOW}/runs/${started.runId}/cancel`, { method: 'POST', body: {} })).status).toBe(200);
    endStep();
    expect(await started.answer).toEqual({ kind: 'ended', status: 'failed', reason: 'interrupted' });
  });

  it('attach: a suspended run ends with its stop and detail', async () => {
    const h = await harness({ actor: asksTheOwner, specs: ['ZZ-1'] });
    const started = await new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }).start({ subject: 'ZZ-1', kind: 'start' });
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1);
    await h.call(`${WORKFLOW}/runs/${started.runId}/cancel`, { method: 'POST', body: {} });
    expect(await started.answer).toEqual({ kind: 'ended', status: 'suspended', reason: 'clarify: Q1' });
  });

  it('serve: a cancelled run ends its step before a resume takes the spec', async () => {
    let works = 0;
    const resumed: number[] = [];
    const actor: Actor = async (act, run) => {
      if (act.step.noteActor !== 'analyst' || act.step.step !== 'work') return undefined;
      works += 1;
      await act.log(`work started ${works}`);
      if (works === 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return { kind: 'ended', sessionId: '', text: '' };
      }
      const options = { command: '/bin/sleep', args: ['30'], cwd: tmpdir(), env: {}, signal: new AbortController().signal };
      const child = run.processes.spawn(options, () => {}, (started) => resumed.push(started.pid));
      await new Promise((resolve) => child.once('exit', resolve));
      return { kind: 'failed', sessionId: '', reason: 'the actor process ended' };
    };
    const h = await harness({ actor, specs: ['ZZ-1'] });
    const lock = join(h.folder, 'locks', 'ZZ-1.lock');
    const first = await startSpec(h, 'ZZ-1');
    await until(() => works === 1);
    expect((await h.call(`${WORKFLOW}/runs/${first.runId}/cancel`, { method: 'POST', body: {} })).status).toBe(200);
    const early = await (await startSpec(h, 'ZZ-1', 'resume')).result;
    expect([early.status, early.error?.message]).toEqual(['failed', 'a run for ZZ-1 exists']);
    await until(() => !existsSync(lock));
    await startSpec(h, 'ZZ-1', 'resume');
    await until(() => resumed.length === 1);
    await first.result;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const third = await (await startSpec(h, 'ZZ-1', 'resume')).result;
    expect([third.status, third.error?.message]).toEqual(['failed', 'a run for ZZ-1 exists']);
    expect([existsSync(lock), alive(resumed[0] ?? 0)]).toEqual([true, true]);
    expect(h.launched).toEqual(['ZZ-1 analyst/work', 'ZZ-1 analyst/work']);
    expect(await noteLog(h, 'ZZ-1')).toEqual(['opened', 'work started 1', 'run interrupted: cancel', 'work started 2']);
  });

  it('serve: cancel does not exit the process', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    cleanups.push(() => exit.mockRestore());
    const h = await harness({ actor: asksTheOwner });
    const first = await startSpec(h, 'ZZ-1');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1);
    await h.call(`${WORKFLOW}/runs/${first.runId}/cancel`, { method: 'POST', body: {} });
    await until(async () => (await noteLog(h, 'ZZ-1')).includes('run suspended: clarify: Q1'));
    expect(exit).not.toHaveBeenCalled();
    expect((await h.call('/health', { token: '' })).status).toBe(200);
  });

  it('serve: SIGTERM writes a suspend line for each run', async () => {
    const h = await harness({ actor: asksTheOwner });
    await startSpec(h, 'ZZ-1');
    await startSpec(h, 'ZZ-2');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1 && (await prompts(h, 'ZZ-2')).length === 1);
    const exits: number[] = [];
    const lines = async () => [...(await noteLog(h, 'ZZ-1')), ...(await noteLog(h, 'ZZ-2'))];
    await serveHangup(
      () => h.served.hangups(),
      (code) => void exits.push(code),
      new SystemClock(),
    )('SIGTERM');
    expect((await lines()).filter((line) => line.startsWith('run suspended:'))).toEqual(['run suspended: clarify: Q1', 'run suspended: clarify: Q1']);
    expect(exits).toEqual([0]);
  });

  it('serve: a prompt waits, then suspends', async () => {
    const h = await harness({ actor: asksTheOwner, questionMinutes: 0.01 });
    const started = await startSpec(h, 'ZZ-1');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1);
    const rows = (await (await h.call('/spec-run/runs')).json()) as Array<{ status: string }>;
    expect(rows.map((row) => row.status)).toEqual(['running']);
    const result = await started.result;
    expect(result.result).toMatchObject({ status: 'suspended', stop: 'clarify' });
  });

  it('serve: a permission prompt waits its own limit', async () => {
    const h = await harness({ actor: asksPermission('ls'), questionMinutes: 10, permissionMinutes: 0.01 });
    const began = Date.now();
    const started = await startSpec(h, 'ZZ-1');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1);
    expect((await prompts(h, 'ZZ-1')).map((prompt) => [prompt.kind, prompt.minutes])).toEqual([['permission', 0.01]]);
    const result = await started.result;
    expect(result.result).toMatchObject({ status: 'suspended', stop: 'permission-prompt' });
    expect(Date.now() - began).toBeLessThan(60_000);
  });

  it('serve: every response and streamed event passes the redactor', async () => {
    const h = await harness({ actor: asksPermission(`echo ${SECRET} ${ESCAPE}[31m`, `run with ${TOKEN}`), permissionMinutes: 0.05 });
    const started = await startSpec(h, 'ZZ-1');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1);
    const listed = await (await h.call('/spec-run/runs/ZZ-1/prompts')).text();
    const stream = await h.call('/spec-run/runs/ZZ-1/progress');
    const reader = stream.body?.getReader();
    let events = '';
    while (!events.includes('"kind":"prompt"')) events += new TextDecoder().decode((await reader?.read())?.value);
    await reader?.cancel();
    const result = await started.result;
    expect(result.result).toMatchObject({ status: 'suspended', stop: 'permission-prompt' });
    const stored = JSON.stringify(await h.store.latest('ZZ-1'));
    expect(stored).toContain('"stopDetail"');
    const workflow = [JSON.stringify(result), await (await h.call(`${WORKFLOW}/runs/${started.runId}`)).text(), await (await h.call(`${WORKFLOW}/runs`)).text()];
    for (const text of [listed, events, stored, ...workflow]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(TOKEN);
      expect([text.includes(ESCAPE), text.includes('\\u001b')]).toEqual([false, false]);
    }
    expect(listed).toContain('[secret: ZZ_SECRET]');
    expect(listed).toContain('[secret: SPEC_RUN_SERVE_TOKEN]');
    const spans = await h.spans();
    expect(spans).toContain("workflow run: 'specRun'");
    expect(spans).not.toContain(SECRET);
    expect(spans).not.toContain(TOKEN);
  });

  it('serve: a run sends its spans, a heartbeat and, at close, its last event to the collector', async () => {
    const collector = await otlpReceiver();
    cleanups.push(() => collector.close());
    const h = await harness({ actor: watchedStep, specs: ['ZZ-1'], telemetry: { otlp: { endpoint: collector.endpoint, protocol: 'http/json' }, heartbeatSeconds: 1 } });
    const bodies = () => collector.received.map((request) => request.body);
    await startSpec(h, 'ZZ-1');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    await until(() => bodies().some((body) => body.includes('specRunLiveness') && body.includes(String.raw`\"specId\":\"ZZ-1\"`)));
    await h.close();
    const sent = bodies().join('\n');
    expect(sent).toContain('workflow_step claim');
    expect(lastEvents(collector.received)).toEqual([{ name: 'run ended', status: 'interrupted' }]);
  });

  it('serve: SIGTERM marks each run with its own outcome, so each sends one last event though its step ends first', async () => {
    const collector = await otlpReceiver();
    cleanups.push(() => collector.close());
    const actor: Actor = (act, run) => (run.specId === 'ZZ-1' ? asksTheOwner(act, run) : holdsTheStep(act, run));
    const h = await harness({ actor, telemetry: { otlp: { endpoint: collector.endpoint, protocol: 'http/json' }, heartbeatSeconds: 30 } });
    const asking = await startSpec(h, 'ZZ-1');
    const holding = await startSpec(h, 'ZZ-2');
    await until(async () => (await prompts(h, 'ZZ-1')).length === 1 && alive(sleepers.get('ZZ-2') ?? 0));
    await serveHangup(
      () => h.served.hangups(),
      () => {},
      new SystemClock(),
    )('SIGTERM');
    await Promise.all([asking.result, holding.result]);
    await h.close();
    const sent = lastEvents(collector.received).sort((left, right) => String(left.name).localeCompare(String(right.name)));
    expect(sent).toEqual([
      { name: 'run ended', status: 'interrupted' },
      { name: 'run suspended: clarify', status: 'suspended' },
    ]);
  });
});

describe('run server meter', () => {
  it('serve: two specs at the same actor keep their own context readings and their own metric series', async () => {
    const h = await harness({ actor: meteredAnalyst() });
    const first = await startSpec(h, 'ZZ-1');
    const second = await startSpec(h, 'ZZ-2');
    await Promise.all([first.result, second.result]);
    const { readings, metrics } = await modelReadings(h);
    expect(readings).toEqual({ 'ZZ-1': 111_111, 'ZZ-2': 222_222 });
    expect(metrics).toContain(CONTEXT_METRIC);
    expect(metrics).toContain('"specId":"ZZ-1"');
    expect(metrics).toContain('"specId":"ZZ-2"');
  });
});

describe('attach', () => {
  it('attach: a view answers a question and sends owner lines through the routes', async () => {
    const h = await harness({ actor: asksTheOwner });
    const shown: ViewEvent[] = [];
    let prompts: ViewPrompts | undefined;
    const stop = new AbortController();
    const attached = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: (given) => {
        prompts = given;
        return { show: (event) => void shown.push(event), close: () => {} };
      },
      signal: stop.signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    await until(() => shown.some((event) => event.kind === 'prompt'));
    const opened = shown.find((event) => event.kind === 'prompt');
    const second: ViewEvent[] = [];
    const refused = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: () => ({ show: (event) => void second.push(event), close: () => {} }),
      signal: new AbortController().signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    await expect(refused).rejects.toThrow('a run for ZZ-1 exists');
    expect(second.some((event) => event.kind === 'line' && event.line.endsWith('refused: a run for ZZ-1 exists'))).toBe(true);
    expect(() => new RunClient({ url: 'http://192.0.2.1:4112', token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS })).toThrow('192.0.2.1 is not local');
    prompts?.idleLine('help');
    await until(() => shown.some((event) => event.kind === 'line' && event.line.startsWith('/tell [<actor>] <words>')));
    if (opened?.kind === 'prompt') prompts?.answer(opened.prompt.id, { kind: 'question', answers: [{ id: 'Q1', key: 'A', words: '' }] });
    await until(async () => (await h.records.get('ZZ-1')?.clarify('analyst'))?.includes('**Answer:** A. "one"') === true);
    await until(() => shown.some((event) => event.kind === 'prompt-closed'));
    expect(shown.some((event) => event.kind === 'row' && event.row.lastEventAt instanceof Date)).toBe(true);
    stop.abort();
    await attached;
  });
  it('attach takes words for a discovery question', async () => {
    const h = await harness({ actor: asksForWords });
    const shown: ViewEvent[] = [];
    let prompts: ViewPrompts | undefined;
    const stop = new AbortController();
    const attached = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: (given) => {
        prompts = given;
        return { show: (event) => void shown.push(event), close: () => {} };
      },
      signal: stop.signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    await until(() => shown.some((event) => event.kind === 'prompt'));
    const opened = shown.find((event) => event.kind === 'prompt');
    if (opened?.kind === 'prompt') prompts?.answer(opened.prompt.id, { kind: 'question', answers: [{ id: 'D1', key: 'other', words: 'the accountant' }] });
    await until(() => shown.some((event) => event.kind === 'prompt-closed'));
    const record = h.records.get('ZZ-1');

    const note = await record?.noteText('analyst');

    expect(note).toContain('### D1 — Who reads the report?\n\n**Answer:** other. "the accountant" (owner, ');
    expect(note).toMatch(/— discovery answered: D1\n/);
    stop.abort();
    await attached;
  });
  it('attach: Shift+Tab and Esc reach the run through their routes, and the words prompt comes back to the view', async () => {
    const h = await harness({ actor: waitsForTheOwner });
    const shown: ViewEvent[] = [];
    let prompts: ViewPrompts | undefined;
    const stop = new AbortController();
    const attached = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: (given) => {
        prompts = given;
        return { show: (event) => void shown.push(event), close: () => {} };
      },
      signal: stop.signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    await until(() => shown.some((event) => event.kind === 'mode' && event.mode === 'ask'));
    await until(() => h.launched.includes('ZZ-1 analyst/work'));
    prompts?.switchMode?.();
    await until(() => shown.some((event) => event.kind === 'mode' && event.mode === 'auto'));
    prompts?.interrupt?.('qa');
    await until(() => shown.some((event) => event.kind === 'line' && event.line === 'qa is not working now'));
    prompts?.interrupt?.('analyst');
    await until(() => shown.some((event) => event.kind === 'prompt' && event.prompt.kind === 'words'));
    const opened = shown.find((event) => event.kind === 'prompt' && event.prompt.kind === 'words');
    if (opened?.kind === 'prompt') prompts?.answer(opened.prompt.id, { kind: 'words', words: 'use the cache' });
    await until(() => resumedPrompts.length > 0);
    expect(resumedPrompts[0]).toContain('owner told: use the cache');
    expect(await (await h.call('/spec-run/runs/ZZ-1/mode', { method: 'POST', token: 'wrong-token' })).status).toBe(401);
    expect(await (await h.call('/spec-run/runs/ZZ-1/interrupt', { method: 'POST', token: 'wrong-token', body: { owner: 'analyst' } })).status).toBe(401);
    expect(await (await h.call('/spec-run/runs/ZZ-1/interrupt', { method: 'POST', body: {} })).status).toBe(400);
    stop.abort();
    await attached;
  });

  it('mode: as root, the mode route never switches to boundary', async () => {
    const h = await harness({ actor: waitsForTheOwner, permissions: { start: 'auto', highest: 'boundary' }, uid: 0 });
    const shown: ViewEvent[] = [];
    const stop = new AbortController();
    const attached = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: () => ({ show: (event) => void shown.push(event), close: () => {} }),
      signal: stop.signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    await until(() => h.launched.includes('ZZ-1 analyst/work'));
    const switched = await h.call('/spec-run/runs/ZZ-1/mode', { method: 'POST' });
    expect(await switched.json()).toEqual({ reply: 'mode: ask, from the next actor launch' });
    stop.abort();
    await attached;
  });

  it('attach: a client whose run server dies prints one plain line that the server is gone', async () => {
    const h = await harness({ actor: holdsTheStep, specs: ['ZZ-1'] });
    const shown: ViewEvent[] = [];
    const attached = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: () => ({ show: (event) => void shown.push(event), close: () => {} }),
      signal: new AbortController().signal,
      start: { subject: 'ZZ-1', kind: 'start' },
    });
    const failure = attached.then(
      () => 'no error',
      (error: unknown) => String(error),
    );
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    await h.close();
    expect(await failure).toBe(`Error: the run server at ${h.url} is gone`);
    const progressLines = readFileSync(progressLogPath(h.folder, 'ZZ-1'), 'utf8').split('\n');
    expect(shown.filter((event) => event.kind === 'line' && !progressLines.includes(event.line))).toEqual([]);
  });

  it('attach: a client whose run server was never there says that no run server answers, not that it is gone', async () => {
    const unused = createServer();
    await new Promise<void>((resolve) => unused.listen(0, '127.0.0.1', resolve));
    const { port } = unused.address() as { port: number };
    await new Promise<void>((resolve) => unused.close(() => resolve()));
    const url = `http://127.0.0.1:${port}`;
    const client = new RunClient({ url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS });
    await expect(client.start({ subject: 'ZZ-1', kind: 'start' })).rejects.toThrow(`no run server answers at ${url}`);
  });

  it('attach: a client that only follows the stream prints one plain line when its run server dies', async () => {
    const h = await harness({ actor: holdsTheStep, specs: ['ZZ-1'] });
    await startSpec(h, 'ZZ-1');
    await until(() => alive(sleepers.get('ZZ-1') ?? 0));
    const shown: ViewEvent[] = [];
    const failure = attachRun({
      client: new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS }),
      view: () => ({ show: (event) => void shown.push(event), close: () => {} }),
      signal: new AbortController().signal,
    }).then(
      () => 'no error',
      (error: unknown) => String(error),
    );
    await until(() => shown.some((event) => event.kind === 'row'));
    await h.close();
    expect(await failure).toBe(`Error: the run server at ${h.url} is gone`);
  });
});

describe('auto-until-architect, served', () => {
  it('serve: a start under the policy suspends at the researcher, and a served resume goes on under the policy', async () => {
    const answering: string[] = [];
    let stopped = false;
    const actor: Actor = async (act) => {
      if (act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
      answering.push(`${act.step.noteActor} ${(await act.record.spec()).auto}`);
      if (act.step.noteActor !== 'researcher' || stopped) return undefined;
      stopped = true;
      await act.stop({ stop: 'blocks', detail: 'the brief needs a decision' });
      return ended();
    };
    const h = await harness({ actor, specs: ['ZZ-1'] });
    const client = new RunClient({ url: h.url, token: TOKEN, specId: 'ZZ-1', paths: SERVER_PATHS });

    const suspended = await (await client.start({ subject: 'ZZ-1', kind: 'start', autonomy: AUTONOMY.untilArchitect })).answer;
    const resumed = await (await client.start({ subject: 'ZZ-1', kind: 'resume' })).answer;

    expect([suspended, resumed]).toEqual([
      { kind: 'ended', status: 'suspended', reason: 'blocks: the brief needs a decision' },
      { kind: 'ended', status: 'success' },
    ]);
    expect(answering).toEqual(['analyst true', 'researcher true', 'researcher true', 'architect false', 'developer false', 'qa false']);
  });
});

describe('title view', () => {
  it('title view: the remote owner terminal sends each title to its followers and replays the last one after the mode', () => {
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-1', questionMinutes: 5 });
    const early: ViewEvent[] = [];
    const late: ViewEvent[] = [];
    terminal.follow((event) => void early.push(event));

    terminal.showMode('ask');
    terminal.showTitle('ZZ-1');
    terminal.showTitle('ZZ-1 · fix login');
    terminal.follow((event) => void late.push(event));

    expect([early, late]).toEqual([
      [
        { kind: 'mode', mode: 'ask' },
        { kind: 'title', text: 'ZZ-1' },
        { kind: 'title', text: 'ZZ-1 · fix login' },
      ],
      [
        { kind: 'mode', mode: 'ask' },
        { kind: 'title', text: 'ZZ-1 · fix login' },
      ],
    ]);
  });
});
