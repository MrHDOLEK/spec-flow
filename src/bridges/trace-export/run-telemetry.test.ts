import { spawn } from 'node:child_process';
import { SystemClock } from '../../lib/clock/index.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mastra } from '@mastra/core';
import { type AnyExportedSpan, type AnySpan, SpanType, type TracingContext, TracingEventType } from '@mastra/core/observability';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { exitAfterShutdown, type MastraPlace, shutdownWithin, specRunMastra } from '../../mastra/spec-run-mastra.ts';
import { processHangupWiring } from '../../mastra/run-wiring.ts';
import { endProcess } from '../../cli.ts';
import type { OpenedRun } from '../../mastra/workflows/run-session.ts';
import { EXIT_WITHIN_MS, type HangupDecided, type HangupExit, hangupHandler } from '../../core/process-engine/runtime/index.ts';
import { type OwnerTerminal, PromptQueue } from '../../owner-prompts/prompt-queue.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { collectorExporter, metadataOnly } from './collector-export.ts';
import { lastEvents, type OtlpReceiver, otlpReceiver } from './otlp-receiver.fixture.ts';
import { SpanMeter } from './span-meter.ts';
import { subjectTraceMetadata } from '../../core/process-engine/values/index.ts';
import { SPEC_TRACE_KEY } from '../../processes/spec-flow/values/index.ts';
import { SpanRedaction } from './span-redaction.ts';
import { specTraceId, startInSpecTrace } from './spec-trace.ts';
import { installPath } from '../../lib/install-root/index.ts';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const requestSchema = z.object({ specId: z.string(), note: z.string().optional() });
const resultSchema = z.object({ status: z.string(), stop: z.string().optional() });

type StandInResult = z.infer<typeof resultSchema>;

function standInRun(work: (tracing?: TracingContext) => Promise<void> = async () => {}, result: StandInResult = { status: 'suspended', stop: 'owner-question' }) {
  const step = createStep({
    id: 'owner-question',
    inputSchema: requestSchema,
    outputSchema: resultSchema,
    execute: async ({ tracingContext }) => {
      await work(tracingContext);
      return result;
    },
  });
  return createWorkflow({ id: 'specRun', inputSchema: requestSchema, outputSchema: resultSchema }).then(step).commit();
}

function scratchMastra(specRun: ReturnType<typeof standInRun>, place: MastraPlace = {}): Mastra {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-telemetry-'));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return specRunMastra(`file:${join(folder, 'spec-run.db')}`, { specRun }, { ...place, observabilityFile: join(folder, 'observability.duckdb') });
}

async function storedTraces(mastra: Mastra): Promise<string[]> {
  await mastra.observability.getDefaultInstance()?.flush();
  const store = await mastra.getStorage()?.getStore('observability');
  if (!store) throw new Error('no observability store');
  const traces: string[] = [];
  for (const root of (await store.listTraces({})).spans) traces.push(JSON.stringify(await store.getTrace({ traceId: root.traceId })));
  return traces;
}

async function standInCollector(answer: boolean): Promise<OtlpReceiver> {
  const receiver = await otlpReceiver(answer);
  cleanups.push(() => receiver.close());
  return receiver;
}

const DUMMY_VALUE = 'dummy-vault-value-7f3e21';
const DUMMY_TOKEN = `ghp_${'Z'.repeat(30)}`;
const SPAN_INPUT_MARK = 'span-input-mark-5c1a';
const SPAN_OUTPUT_MARK = 'span-output-mark-8d2f';
const SYSTEM_TEXT_MARK = 'system-text-mark-4a9c';
const UNKNOWN_TEXT_MARK = 'unknown-text-mark-e61b';
const UNKNOWN_ATTRIBUTE = 'futureMastraText';
const ERROR_ARGUMENT_MARK = 'error-argument-mark-31f0';
const COLLECTOR_TOKEN = 'collector-token-9b2e44';
const MODEL_TURN_MS = 20;
const LAST_SPAN = 'last-span-3e7a';
const STUCK_SHUTDOWN_MS = 200;

const waitingOwner: OwnerTerminal = {
  present: true,
  choose: () => new Promise(() => {}),
  allowOrDeny: () => new Promise(() => {}),
  close: () => {},
};

describe('run telemetry', { timeout: PROCESS_TEST_MS }, () => {
  it('redaction: spans hold no value the secret source read and no token pattern', async () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', DUMMY_VALUE);
    const mastra = scratchMastra(standInRun(), { redactor });
    cleanups.push(() => mastra.shutdown());
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1', note: `the key ${DUMMY_VALUE} and ${DUMMY_TOKEN}` } });
    const traces = (await storedTraces(mastra)).join('\n');
    expect(traces).toContain('[secret: SPEC_VAULT_KEY]');
    expect(traces).toContain('[secret: ghp_]');
    expect(traces).not.toContain(DUMMY_VALUE);
    expect(traces).not.toContain(DUMMY_TOKEN);
  });

  it('telemetry: meter on model spans', async () => {
    const meter = new SpanMeter(SPEC_TRACE_KEY);
    const workflow = standInRun(async (tracing) => {
      const parent = tracing?.currentSpan;
      if (!parent) throw new Error('no workflow span');
      const agent = parent.createChildSpan({ type: SpanType.AGENT_RUN, name: "agent run: 'spec-run-developer'", entityId: 'spec-run-developer', metadata: subjectTraceMetadata(SPEC_TRACE_KEY, 'ZZ-1') });
      const model = agent.createChildSpan({ type: SpanType.MODEL_GENERATION, name: "llm: 'opus'", attributes: { model: 'opus' } });
      await new Promise((resolve) => setTimeout(resolve, MODEL_TURN_MS));
      meter.record({ at: new Date(), specId: 'ZZ-1', owner: 'developer', actor: 'developer', usedTokens: 123_456, limitTokens: 500_000, windowTokens: 200_000, atLimit: false });
      model.end();
      agent.end();
    });
    const mastra = scratchMastra(workflow, { meter });
    cleanups.push(() => mastra.shutdown());
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1' } });
    const [trace] = await storedTraces(mastra);
    const model = (JSON.parse(trace ?? '{}') as { spans?: Array<{ spanType: string; attributes?: object }> }).spans?.find((span) => span.spanType === SpanType.MODEL_GENERATION);
    expect(model?.attributes).toMatchObject({ contextUsedTokens: 123_456, contextWindowTokens: 200_000, contextLimitTokens: 500_000 });
  });

  it('telemetry: the collector gets span metadata, the heartbeat and the last event, with no span input and no Mastra log', async () => {
    const collector = await standInCollector(true);
    const redactor = new SecretRedactor();
    const exporter = await collectorExporter(
      { endpoint: collector.endpoint, protocol: 'http/json', headerSecret: 'COLLECTOR_TOKEN' },
      { redactor, runWorkflowId: 'specRun' },
      { secret: async () => COLLECTOR_TOKEN },
    );
    const mastra = scratchMastra(standInRun(), { redactor, collector: exporter });
    exporter.startHeartbeat(30, () => [{ specId: 'ZZ-1', owner: 'developer', step: 'developer', stallSecondsLeft: 1200 }]);
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1', note: SPAN_INPUT_MARK } });
    mastra.getLogger().warn('mastra log line 0d4f');
    expect(await shutdownWithin(mastra)).toBe('done');
    const traces = collector.received.filter((request) => request.path === '/v1/traces');
    const bodies = traces.map((request) => request.body).join('\n');
    expect(bodies).toContain('invoke_workflow specRun');
    expect(bodies).toContain('heartbeat');
    expect(bodies).toContain('stallSecondsLeft');
    expect(bodies).toContain('run suspended: owner-question');
    expect(bodies).not.toContain(SPAN_INPUT_MARK);
    expect(traces.every((request) => request.headers.authorization === `Bearer ${COLLECTOR_TOKEN}`)).toBe(true);
    expect(collector.received.map((request) => request.path)).not.toContain('/v1/logs');
    expect(redactor.redact(`header ${COLLECTOR_TOKEN}`)).toBe('header [secret: COLLECTOR_TOKEN]');
  });

  it("telemetry: the collector gets only the metadata attributes of a Mastra agent's spans, while the store keeps them all", async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    const workflow = standInRun(async (tracing) => {
      const parent = tracing?.currentSpan;
      if (!parent) throw new Error('no workflow span');
      const agent = parent.createChildSpan({
        type: SpanType.AGENT_RUN,
        name: "agent run: 'spec-run-researcher'",
        entityId: 'spec-run-researcher',
        input: SPAN_INPUT_MARK,
        metadata: subjectTraceMetadata(SPEC_TRACE_KEY, 'ZZ-1'),
        attributes: { conversationId: 'thread-ZZ-1', maxSteps: 7, instructions: SYSTEM_TEXT_MARK, ...{ [UNKNOWN_ATTRIBUTE]: UNKNOWN_TEXT_MARK } },
      });
      agent
        .createChildSpan({
          type: SpanType.PROCESSOR_RUN,
          name: 'workspace:mount:instructions',
          attributes: { processorIndex: 2, messageListMutations: [{ type: 'addSystem', count: 1, text: SYSTEM_TEXT_MARK }] },
        })
        .end({ output: SPAN_OUTPUT_MARK });
      const model = agent.createChildSpan({
        type: SpanType.MODEL_GENERATION,
        name: "llm: 'opus'",
        attributes: { model: 'opus', provider: 'anthropic', usage: { inputTokens: 1200, outputTokens: 34 }, costContext: { estimatedCost: 0.0421, costUnit: 'usd', costMetadata: { note: UNKNOWN_TEXT_MARK } } },
      });
      model.end({ output: { text: SPAN_OUTPUT_MARK } });
      agent.end({ output: { text: SPAN_OUTPUT_MARK } });
    });
    const mastra = scratchMastra(workflow, { collector: exporter });
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1' } });
    const stored = (await storedTraces(mastra)).join('\n');
    expect(await shutdownWithin(mastra)).toBe('done');
    const bodies = collector.received.map((request) => request.body).join('\n');
    for (const mark of [SPAN_INPUT_MARK, SPAN_OUTPUT_MARK, SYSTEM_TEXT_MARK, UNKNOWN_TEXT_MARK, UNKNOWN_ATTRIBUTE, 'messageListMutations']) expect(bodies).not.toContain(mark);
    expect(bodies).toContain('thread-ZZ-1');
    expect(bodies).toContain('spec-run-researcher');
    for (const mark of [SYSTEM_TEXT_MARK, UNKNOWN_TEXT_MARK, 'messageListMutations']) expect(stored).toContain(mark);
  });

  it("telemetry: the collector gets a span error's class, never its message or stack, while the store keeps them", async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    const failure = new TypeError(`upstream refused ${ERROR_ARGUMENT_MARK} with key ${UNKNOWN_TEXT_MARK}`);
    const workflow = standInRun(async (tracing) => {
      const parent = tracing?.currentSpan;
      if (!parent) throw new Error('no workflow span');
      parent.createChildSpan({ type: SpanType.TOOL_CALL, name: "tool: 'probe'", entityId: 'probe' }).error({ error: failure, endSpan: true });
    });
    const mastra = scratchMastra(workflow, { collector: exporter });
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1' } });
    const stored = (await storedTraces(mastra)).join('\n');
    expect(await shutdownWithin(mastra)).toBe('done');
    const bodies = collector.received.map((request) => request.body).join('\n');
    for (const mark of [ERROR_ARGUMENT_MARK, UNKNOWN_TEXT_MARK, 'run-telemetry.test.ts']) expect(bodies).not.toContain(mark);
    expect(bodies).toContain('TypeError');
    for (const mark of [ERROR_ARGUMENT_MARK, UNKNOWN_TEXT_MARK]) expect(stored).toContain(mark);
  });

  it("telemetry: the collector form of a Mastra agent span keeps only the attributes the run names as metadata", () => {
    const span = {
      id: 'a1b2c3d4e5f60718',
      traceId: 'f'.repeat(32),
      name: "agent run: 'spec-run-researcher'",
      type: SpanType.AGENT_RUN,
      entityId: 'spec-run-researcher',
      startTime: new Date(),
      isRootSpan: false,
      isEvent: false,
      input: SPAN_INPUT_MARK,
      output: SPAN_OUTPUT_MARK,
      metadata: { ...subjectTraceMetadata(SPEC_TRACE_KEY, 'ZZ-1'), note: UNKNOWN_TEXT_MARK },
      attributes: {
        conversationId: 'thread-ZZ-1',
        maxSteps: 7,
        model: 'opus',
        provider: 'anthropic',
        status: 'success',
        completionStartTime: new Date(0),
        timeToFirstTokenMs: 420,
        usage: { inputTokens: 1200, outputTokens: 34 },
        contextUsedTokens: 123_456,
        contextWindowTokens: 200_000,
        contextLimitTokens: 500_000,
        costContext: { provider: 'anthropic', model: 'opus', estimatedCost: 0.0421, costUnit: 'usd', costMetadata: { note: UNKNOWN_TEXT_MARK } },
        instructions: SYSTEM_TEXT_MARK,
        messageListMutations: [{ type: 'addSystem', count: 1, text: SYSTEM_TEXT_MARK }],
        [UNKNOWN_ATTRIBUTE]: UNKNOWN_TEXT_MARK,
      },
    } as unknown as AnyExportedSpan;
    const before = structuredClone(span);
    const sent = metadataOnly(span);
    expect(JSON.stringify(sent)).not.toMatch(new RegExp([SPAN_INPUT_MARK, SPAN_OUTPUT_MARK, SYSTEM_TEXT_MARK, UNKNOWN_TEXT_MARK, UNKNOWN_ATTRIBUTE, 'messageListMutations'].join('|')));
    expect(sent.attributes).toEqual({
      conversationId: 'thread-ZZ-1',
      maxSteps: 7,
      model: 'opus',
      provider: 'anthropic',
      status: 'success',
      completionStartTime: new Date(0),
      timeToFirstTokenMs: 420,
      usage: { inputTokens: 1200, outputTokens: 34 },
      contextUsedTokens: 123_456,
      contextWindowTokens: 200_000,
      contextLimitTokens: 500_000,
      costContext: { provider: 'anthropic', model: 'opus', estimatedCost: 0.0421, costUnit: 'usd' },
    });
    expect(sent).toMatchObject({ name: span.name, entityId: 'spec-run-researcher', type: SpanType.AGENT_RUN });
    expect(span).toEqual(before);
  });

  it('telemetry: a hangup sends the last event and the last spans before the process exits', async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    let atStep: () => void = () => {};
    const stepRunning = new Promise<void>((resolve) => {
      atStep = resolve;
    });
    let release: () => void = () => {};
    const mastra = scratchMastra(
      standInRun(async (tracing) => {
        tracing?.currentSpan?.createChildSpan({ type: SpanType.TOOL_CALL, name: LAST_SPAN, entityId: LAST_SPAN, entityName: LAST_SPAN }).end();
        atStep();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }),
      { collector: exporter },
    );
    const run = await mastra.getWorkflow('specRun').createRun();
    const running = run.start({ inputData: { specId: 'ZZ-1' } }).catch(() => undefined);
    cleanups.push(async () => {
      release();
      await running;
    });
    await stepRunning;
    const queue = new PromptQueue({ terminal: waitingOwner, permissionMinutes: 10 });
    void queue.askPermission({ owner: 'analyst', sessionId: 's-1' }, { tool: 'Bash', inputText: 'git tag zz', inputHash: 'abc', title: 'git tag zz' });
    const exitCode = new Promise<number>((resolve) => {
      void hangupHandler({
        clock: new SystemClock(),
        queue,
        endChildren: async () => {},
        writeSuspend: async () => {},
        writeInterrupted: async () => {},
        decided: (outcome) => exporter.hungUp(outcome),
        exit: exitAfterShutdown(() => mastra, resolve),
      })('SIGTERM');
    });
    expect(await exitCode).toBe(1);
    const bodies = collector.received.map((request) => request.body).join('\n');
    expect(lastEvents(collector.received)).toEqual([{ name: 'run suspended: permission-prompt', status: 'suspended' }]);
    expect(bodies).toContain(LAST_SPAN);
  });

  it.each([
    { pending: true, last: { name: 'run suspended: permission-prompt', status: 'suspended' } },
    { pending: false, last: { name: 'run ended', status: 'interrupted' } },
  ])('telemetry: a hangup whose step ends first sends one last event, the hangup one (prompt pending: $pending)', async ({ pending, last }) => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    let atStep: () => void = () => {};
    const stepRunning = new Promise<void>((resolve) => {
      atStep = resolve;
    });
    let release: () => void = () => {};
    const mastra = scratchMastra(
      standInRun(
        async () => {
          atStep();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        },
        { status: 'failed' },
      ),
      { collector: exporter },
    );
    const run = await mastra.getWorkflow('specRun').createRun();
    const running = run.start({ inputData: { specId: 'ZZ-1' } }).catch(() => undefined);
    await stepRunning;
    const queue = new PromptQueue({ terminal: waitingOwner, permissionMinutes: 10 });
    if (pending) void queue.askPermission({ owner: 'analyst', sessionId: 's-1' }, { tool: 'Bash', inputText: 'git tag zz', inputHash: 'abc', title: 'git tag zz' });
    const exitCode = new Promise<number>((resolve) => {
      void hangupHandler({
        clock: new SystemClock(),
        queue,
        endChildren: async () => {
          release();
          await running;
        },
        writeSuspend: async () => {},
        writeInterrupted: async () => {},
        decided: (outcome) => exporter.hungUp(outcome),
        exit: exitAfterShutdown(() => mastra, resolve),
      })('SIGTERM');
    });
    expect(await exitCode).toBe(1);
    expect(lastEvents(collector.received)).toEqual([last]);
  });

  it("telemetry: a SIGTERM through the CLI's hangup wiring sends one last event, the hangup one, though the step ends first", async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    let atStep: () => void = () => {};
    const stepRunning = new Promise<void>((resolve) => {
      atStep = resolve;
    });
    let release: () => void = () => {};
    const mastra = scratchMastra(
      standInRun(
        async () => {
          atStep();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        },
        { status: 'failed' },
      ),
      { collector: exporter },
    );
    const run = await mastra.getWorkflow('specRun').createRun();
    const running = run.start({ inputData: { specId: 'ZZ-1' } }).catch(() => undefined);
    await stepRunning;
    const home = mkdtempSync(join(tmpdir(), 'spec-run-cli-hangup-'));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const opened = {
      control: {
        hangupSteps: (exit: HangupExit, decided?: HangupDecided) => ({
          queue: new PromptQueue({ terminal: waitingOwner, permissionMinutes: 10 }),
          ...(decided ? { decided } : {}),
          endChildren: async () => {
            release();
            await running;
          },
          writeSuspend: async () => {},
          writeInterrupted: async () => {},
          exit,
          clock: new SystemClock(),
        }),
      },
    } as unknown as OpenedRun;
    const before = process.listeners('SIGTERM');
    let hangingUp: () => boolean = () => false;
    const exitCode = new Promise<number>((resolve) => {
      const hangup = processHangupWiring({ redactor: new SecretRedactor(), home, cwd: home, env: { HOME: home }, terminal: waitingOwner }, { mastra: () => mastra, collector: () => exporter, exit: resolve });
      hangingUp = hangup.hangingUp;
      const hooks = hangup.wiring().onOpen?.(opened);
      cleanups.push(() => hooks?.detach());
    });
    for (const listener of process.listeners('SIGTERM').filter((listener) => !before.includes(listener))) listener('SIGTERM');
    expect(await exitCode).toBe(1);
    expect(lastEvents(collector.received)).toEqual([{ name: 'run ended', status: 'interrupted' }]);
    expect(hangingUp()).toBe(true);
    const afterMain: string[] = [];
    await endProcess(0, { hangingUp, shutdown: async () => void afterMain.push('shutdown'), exit: (code) => void afterMain.push(`exit ${code}`) });
    expect(afterMain).toEqual([]);
  });

  it('telemetry: a run whose root span ends while the shutdown sends its marked last event gets no second one', async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    const root = {
      id: 'a1b2c3d4e5f60718',
      traceId: 'f'.repeat(32),
      name: 'workflow run: specRun',
      type: SpanType.WORKFLOW_RUN,
      entityId: 'specRun',
      startTime: new Date(),
      isRootSpan: true,
      isEvent: false,
      metadata: { runId: 'run-1' },
    } as AnyExportedSpan;
    const other = { ...root, id: 'b1b2c3d4e5f60718', traceId: 'e'.repeat(32), metadata: { runId: 'run-2' } } as AnyExportedSpan;
    for (const span of [root, other]) await exporter.exportTracingEvent({ type: TracingEventType.SPAN_STARTED, exportedSpan: span });
    exporter.hungUp({ status: 'interrupted', stop: 'SIGTERM' }, 'run-1');
    exporter.hungUp({ status: 'suspended', stop: 'clarify' }, 'run-2');
    const closing = exporter.shutdown();
    await exporter.exportTracingEvent({ type: TracingEventType.SPAN_ENDED, exportedSpan: { ...root, endTime: new Date(), output: { status: 'failed' } } as AnyExportedSpan });
    await closing;
    expect(lastEvents(collector.received)).toEqual([
      { name: 'run ended', status: 'interrupted' },
      { name: 'run suspended: clarify', status: 'suspended' },
    ]);
  });

  it('telemetry: a hangup whose steps hang exits within 30 seconds, the telemetry shutdown included', async () => {
    vi.useFakeTimers();
    cleanups.push(() => {
      vi.useRealTimers();
    });
    const stuck = { shutdown: () => new Promise<void>(() => {}) } as unknown as Mastra;
    const exitedAt: number[] = [];
    const started = Date.now();
    void hangupHandler({
      clock: new SystemClock(),
      queue: new PromptQueue({ terminal: waitingOwner, permissionMinutes: 10 }),
      endChildren: () => new Promise<void>(() => {}),
      writeSuspend: async () => {},
      writeInterrupted: async () => {},
      exit: exitAfterShutdown(
        () => stuck,
        () => exitedAt.push(Date.now() - started),
      ),
    })('SIGTERM');
    await vi.advanceTimersByTimeAsync(EXIT_WITHIN_MS);
    expect(exitedAt).toHaveLength(1);
    expect(exitedAt[0]).toBeLessThanOrEqual(EXIT_WITHIN_MS);
  });

  it('telemetry: a shutdown that waits on nothing still ends at its limit, so the process exits with its own code', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'spec-run-shutdown-limit-'));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const script = join(folder, 'stuck-shutdown.ts');
    writeFileSync(
      script,
      [
        `import { shutdownWithin } from ${JSON.stringify(installPath('src', 'mastra', 'spec-run-mastra.ts'))};`,
        'const stuck = { shutdown: () => new Promise(() => {}) };',
        `process.stderr.write(await shutdownWithin(stuck, ${STUCK_SHUTDOWN_MS}));`,
        'process.exit(1);',
      ].join('\n'),
    );
    expect(await finished(script)).toEqual({ code: 1, stderr: 'timed out' });
  });

  it('telemetry: a remote http:// endpoint is refused', async () => {
    const asked: string[] = [];
    const made = collectorExporter(
      { endpoint: 'http://collector.example.net:4318', protocol: 'http/protobuf', headerSecret: 'COLLECTOR_TOKEN' },
      { redactor: new SecretRedactor(), runWorkflowId: 'specRun' },
      {
        secret: async (name) => {
          asked.push(name);
          return COLLECTOR_TOKEN;
        },
      },
    );
    await expect(made).rejects.toThrow('refuses http:// to a host that is not local');
    expect(asked).toEqual([]);
  });

  it('telemetry: shutdown stops waiting for a collector that does not answer', async () => {
    const collector = await standInCollector(false);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), runWorkflowId: 'specRun' }, { secret: async () => '' });
    const mastra = scratchMastra(standInRun(), { collector: exporter });
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1' } });
    const started = Date.now();
    expect(await shutdownWithin(mastra, 300)).toBe('timed out');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('telemetry: one trace per spec across a start and a resume', async () => {
    const mastra = scratchMastra(standInRun());
    cleanups.push(() => mastra.shutdown());
    const workflow = mastra.getWorkflow('specRun');
    await startInSpecTrace(await workflow.createRun(), { specId: 'ZZ-1' }, REPOSITORY);
    await startInSpecTrace(await workflow.createRun(), { specId: 'ZZ-1' }, REPOSITORY);
    await startInSpecTrace(await workflow.createRun(), { specId: 'ZZ-2' }, REPOSITORY);
    await startInSpecTrace(await workflow.createRun(), { specId: 'ZZ-1' }, OTHER_REPOSITORY);
    await mastra.observability.getDefaultInstance()?.flush();
    const store = await mastra.getStorage()?.getStore('observability');
    const roots = (await store?.listTraces({}))?.spans ?? [];
    expect(roots).toHaveLength(4);
    expect(roots.filter((root) => root.traceId === specTraceId('ZZ-1', REPOSITORY))).toHaveLength(2);
    expect(roots.filter((root) => root.traceId === specTraceId('ZZ-2', REPOSITORY))).toHaveLength(1);
    expect(roots.filter((root) => root.traceId === specTraceId('ZZ-1', OTHER_REPOSITORY))).toHaveLength(1);
  });

  it('redaction: an object met twice in one span is redacted in both places', () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', DUMMY_VALUE);
    const shared = { note: `the key ${DUMMY_VALUE}` };
    const span = { name: 'step', input: { first: shared, again: shared } } as unknown as AnySpan;
    const redacted = JSON.stringify(new SpanRedaction(redactor).process(span)?.input);
    expect(redacted).not.toContain(DUMMY_VALUE);
    expect(redacted.split('[secret: SPEC_VAULT_KEY]')).toHaveLength(3);
  });

  it('redaction: Mastra log lines reach the store redacted', async () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', DUMMY_VALUE);
    const mastra = scratchMastra(standInRun(), { redactor });
    cleanups.push(() => mastra.shutdown());
    const tracing = mastra.observability.getDefaultInstance();
    const span = tracing?.startSpan({ type: SpanType.GENERIC, name: 'log probe' });
    mastra.getLogger().info(`tool output with ${DUMMY_VALUE}`, { output: DUMMY_VALUE });
    mastra.getLogger().error(`step failed: ${DUMMY_VALUE}`);
    span?.end();
    await tracing?.flush();
    const store = await mastra.getStorage()?.getStore('observability');
    const logs = JSON.stringify(await store?.listLogs({ pagination: { page: 0, perPage: LISTED_ROWS } }));
    expect(logs).toContain('step failed: [secret: SPEC_VAULT_KEY]');
    expect(logs).not.toContain(DUMMY_VALUE);
  });

  it('store: a run writes while Studio reads the one DuckDB file, and Studio sees its spans, metrics and logs', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'spec-run-two-processes-'));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const [studio, run] = await Promise.all([finished(processScript(folder, 'studio')), finished(processScript(folder, 'run'))]);
    expect(run).toEqual({ code: 0, stderr: '' });
    expect(studio).toEqual({ code: 0, stderr: '' });
  });
});

const REPOSITORY = '/work/agents';
const OTHER_REPOSITORY = '/work/website';
const LISTED_ROWS = 100;
const RUN_ROUNDS = 6;
const RUN_ROUND_GAP_MS = 150;
const STUDIO_WAIT_MS = 30_000;
const STUDIO_POLL_MS = 50;

function processScript(folder: string, role: 'run' | 'studio'): string {
  const script = join(folder, `${role}.ts`);
  const opening = [
    "import { setTimeout as sleep } from 'node:timers/promises';",
    `import { specRunMastra } from ${JSON.stringify(installPath('src', 'mastra', 'spec-run-mastra.ts'))};`,
    `import { SpanMeter } from ${JSON.stringify(join(import.meta.dirname, 'span-meter.ts'))};`,
    `const meter = new SpanMeter(${JSON.stringify(SPEC_TRACE_KEY)});`,
    `const mastra = specRunMastra(${JSON.stringify(`file:${join(folder, `${role}.db`)}`)}, {}, { observabilityFile: ${JSON.stringify(join(folder, 'observability.duckdb'))}, meter });`,
  ];
  const runBody = [
    'const tracing = mastra.observability.getDefaultInstance();',
    `for (let round = 1; round <= ${RUN_ROUNDS}; round += 1) {`,
    "  const span = tracing.startSpan({ type: 'generic', name: 'run span ' + round });",
    "  meter.record({ at: new Date(), specId: 'ZZ-1', owner: 'developer', actor: 'developer', usedTokens: 4200 + round, limitTokens: 500000, windowTokens: 200000, atLimit: false });",
    "  mastra.getLogger().info('run log line ' + round);",
    '  span.end();',
    '  await tracing.flush();',
    `  await sleep(${RUN_ROUND_GAP_MS});`,
    '}',
  ];
  const studioBody = [
    "const store = await mastra.getStorage().getStore('observability');",
    `const listed = { pagination: { page: 0, perPage: ${LISTED_ROWS} } };`,
    `const last = ${RUN_ROUNDS};`,
    `const until = Date.now() + ${STUDIO_WAIT_MS};`,
    'let seen = {};',
    'while (Date.now() < until) {',
    '  const spans = JSON.stringify(await store.listTraces(listed));',
    '  const metrics = JSON.stringify(await store.listMetrics(listed));',
    '  const logs = JSON.stringify(await store.listLogs(listed));',
    "  seen = { spans: spans.includes('run span ' + last), metrics: metrics.includes('spec_run_context_used_tokens') && metrics.includes(String(4200 + last)), logs: logs.includes('run log line ' + last) };",
    '  if (seen.spans && seen.metrics && seen.logs) break;',
    `  await sleep(${STUDIO_POLL_MS});`,
    '}',
    "if (!(seen.spans && seen.metrics && seen.logs)) process.stderr.write('studio missed the run: ' + JSON.stringify(seen) + '\\n');",
  ];
  writeFileSync(script, [...opening, ...(role === 'run' ? runBody : studioBody), 'await mastra.shutdown();'].join('\n'));
  return script;
}

function finished(script: string): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, stderr }));
  });
}
