import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Mastra } from '@mastra/core';
import { createHonoServer } from '@mastra/deployer/server';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type HostedWorkflowSet, hostMastra, type MastraPlace, planWorkflow, pruneStore, studioServer, useHost } from './index.ts';
import { FIXED_SECRET_NAMES } from '../../adapters/secret-store/index.ts';
import { physicalPlan } from '../../core/process-engine/api/index.ts';
import { SPEC_RUN_STEPS } from '../../processes/spec-flow/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { observabilityFileBeside } from '../../core/process-engine/values/index.ts';

const LONG_AGO = new Date(Date.now() - 60 * 60_000);
const RECOVERY_WAIT_MS = 1500;

const PLANNED: HostedWorkflowSet = { specRun: planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS) };

function scratchHost(url: string, workflows: HostedWorkflowSet = PLANNED, place: Partial<MastraPlace> = {}): Mastra {
  return hostMastra(url, workflows, { secretNames: FIXED_SECRET_NAMES, ...place });
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratchStore(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-ownership-'));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return `file:${join(folder, 'spec-run.db')}`;
}

async function workflowsOf(mastra: Mastra) {
  const store = await mastra.getStorage()?.getStore('workflows');
  if (!store) throw new Error('no workflows store');
  return store;
}

async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function orphanOf(first: Mastra, workflowName: string, inputData: Record<string, unknown>, entered: () => boolean, release: () => void): Promise<string> {
  const run = await first.getWorkflow(workflowName).createRun();
  const ended = run.start({ inputData });
  const store = await workflowsOf(first);
  await until(async () => entered() && (await store.loadWorkflowSnapshot({ workflowName, runId: run.runId }))?.status === 'running', 'a running snapshot');
  const snapshot = await store.loadWorkflowSnapshot({ workflowName, runId: run.runId });
  if (!snapshot) throw new Error('no snapshot');
  const orphan = `${run.runId}-orphan`;
  await store.persistWorkflowSnapshot({ workflowName, runId: orphan, snapshot: { ...snapshot, runId: orphan }, createdAt: LONG_AGO, updatedAt: LONG_AGO });
  cleanups.push(async () => {
    release();
    await ended.catch(() => undefined);
    await first.shutdown();
  });
  return orphan;
}

describe('ownership', { timeout: PROCESS_TEST_MS }, () => {
  it('ownership: a second Mastra on the same store restarts no run', async () => {
    const url = scratchStore();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let claimed = 0;
    useHost(async () => {
      claimed += 1;
      await held;
      throw new Error('the first process is gone');
    });
    const orphan = await orphanOf(scratchHost(url), 'specRun', { specId: 'ZZ-1', kind: 'start' }, () => claimed === 1, release);
    const second = scratchHost(url);
    cleanups.push(() => second.shutdown());
    let restarted = 0;
    useHost(async () => {
      restarted += 1;
      throw new Error('restarted');
    });
    await second.restartAllActiveWorkflowRuns();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(restarted).toBe(0);
    expect((await (await workflowsOf(second)).loadWorkflowSnapshot({ workflowName: 'specRun', runId: orphan }))?.status).toBe('running');
  });

  it("ownership: a second Mastra's workers recover no run, even of a workflow that allows it", async () => {
    const url = scratchStore();
    let runs = 0;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = createStep({
      id: 'hold',
      inputSchema: z.object({}),
      outputSchema: z.object({}),
      execute: async () => {
        runs += 1;
        if (runs === 1) await held;
        return {};
      },
    });
    const probe = createWorkflow({ id: 'probe', inputSchema: z.object({}), outputSchema: z.object({}) }).then(hold).commit();
    const orphan = await orphanOf(scratchHost(url, { probe }), 'probe', {}, () => runs === 1, release);
    const second = scratchHost(url, { probe });
    cleanups.push(() => second.shutdown());
    await second.startWorkers();
    await new Promise((resolve) => setTimeout(resolve, RECOVERY_WAIT_MS));
    expect(runs).toBe(1);
    expect((await (await workflowsOf(second)).loadWorkflowSnapshot({ workflowName: 'probe', runId: orphan }))?.status).toBe('running');
  });
});

const STAND_IN_TOKEN = 'stand-in-studio-token';

function echoWorkflow() {
  const echo = createStep({
    id: 'echo',
    inputSchema: z.object({ SPEC_VAULT_KEY: z.string() }),
    outputSchema: z.object({ seen: z.boolean() }),
    execute: async () => ({ seen: true }),
  });
  return createWorkflow({ id: 'specRun', inputSchema: z.object({ SPEC_VAULT_KEY: z.string() }), outputSchema: z.object({ seen: z.boolean() }) }).then(echo).commit();
}

async function storedSpans(url: string): Promise<string> {
  const reader = scratchHost(url, { specRun: echoWorkflow() });
  cleanups.push(() => reader.shutdown());
  const store = await reader.getStorage()?.getStore('observability');
  if (!store) throw new Error('no observability store');
  const traces = await store.listTraces({});
  const spans: string[] = [];
  for (const root of traces.spans) spans.push(JSON.stringify(await store.getTrace({ traceId: root.traceId })));
  return spans.join('\n');
}

describe('studio server', { timeout: PROCESS_TEST_MS }, () => {
  it('studio: a workflow start without the token is refused, even as a dev playground request, and the token opens it', async () => {
    const mastra = scratchHost(scratchStore(), { specRun: echoWorkflow() }, { server: studioServer(STAND_IN_TOKEN) });
    cleanups.push(() => mastra.shutdown());
    const saved = process.env.MASTRA_DEV;
    process.env.MASTRA_DEV = 'true';
    cleanups.push(() => {
      if (saved === undefined) delete process.env.MASTRA_DEV;
      else process.env.MASTRA_DEV = saved;
    });
    const app = await createHonoServer(mastra, { tools: {} });
    const start = (headers: Record<string, string>) =>
      app.request('/api/workflows/specRun/start-async', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ inputData: { SPEC_VAULT_KEY: 'k' } }),
      });
    expect((await start({})).status).toBe(401);
    expect((await start({ 'x-mastra-dev-playground': 'true' })).status).toBe(401);
    expect((await start({ authorization: 'Bearer wrong-token' })).status).toBe(401);
    expect((await start({ authorization: `Bearer ${STAND_IN_TOKEN}` })).status).toBe(200);
  });

  it('studio: Studio listens on the loopback address only and serves no MCP endpoint', () => {
    const server = studioServer(STAND_IN_TOKEN);
    expect(server.host).toBe('127.0.0.1');
    expect(server.mcp?.enabled).toBe(false);
    expect(scratchHost(scratchStore()).getServer()?.mcp?.enabled).toBe(false);
  });
});

describe('store', { timeout: PROCESS_TEST_MS }, () => {
  it("secrets: a stored span holds no value of a secret source's name", async () => {
    const url = scratchStore();
    const mastra = scratchHost(url, { specRun: echoWorkflow() }, { secretNames: ['SPEC_VAULT_KEY'] });
    const run = await mastra.getWorkflow('specRun').createRun();
    expect((await run.start({ inputData: { SPEC_VAULT_KEY: 'dummy-vault-value-31c9' } })).status).toBe('success');
    await mastra.shutdown();
    const spans = await storedSpans(url);
    expect(spans).toContain('SPEC_VAULT_KEY');
    expect(spans).not.toContain('dummy-vault-value-31c9');
  });

  it('store: the store prunes spans, metrics, logs and workflow runs past their age', async () => {
    const url = scratchStore();
    const observabilityFile = observabilityFileBeside(url);
    const mastra = scratchHost(url, PLANNED, { observabilityFile });
    cleanups.push(() => mastra.shutdown());
    const pruned = await pruneStore(mastra);
    expect(observabilityFile).toBe(join(dirname(url.slice('file:'.length)), 'observability.duckdb'));
    expect(pruned.map((result) => result.table)).toEqual(expect.arrayContaining(['span_events', 'metric_events', 'log_events', 'mastra_workflow_snapshot']));
  });
});
