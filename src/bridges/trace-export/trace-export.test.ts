import { type AnyExportedSpan, type AnySpan, SpanType, TracingEventType } from '@mastra/core/observability';
import { afterEach, describe, expect, it } from 'vitest';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { collectorExporter, metadataOnly } from './collector-export.ts';
import { lastEvents, type OtlpReceiver, otlpReceiver } from './otlp-receiver.fixture.ts';
import { subjectTraceMetadata } from '../../core/process-engine/values/index.ts';
import { SPEC_TRACE_KEY } from '../../processes/spec-flow/values/index.ts';
import { SpanRedaction } from './span-redaction.ts';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function standInCollector(answer: boolean): Promise<OtlpReceiver> {
  const receiver = await otlpReceiver(answer);
  cleanups.push(() => receiver.close());
  return receiver;
}

const DUMMY_VALUE = 'dummy-vault-value-7f3e21';
const SPAN_INPUT_MARK = 'span-input-mark-5c1a';
const SPAN_OUTPUT_MARK = 'span-output-mark-8d2f';
const SYSTEM_TEXT_MARK = 'system-text-mark-4a9c';
const UNKNOWN_TEXT_MARK = 'unknown-text-mark-e61b';
const UNKNOWN_ATTRIBUTE = 'futureMastraText';
const COLLECTOR_TOKEN = 'collector-token-9b2e44';

describe('run telemetry', { timeout: PROCESS_TEST_MS }, () => {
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

  it('telemetry: a run whose root span ends while the shutdown sends its marked last event gets no second one', async () => {
    const collector = await standInCollector(true);
    const exporter = await collectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), hostWorkflowId: 'specRun' }, { secret: async () => '' });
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

  it('telemetry: a remote http:// endpoint is refused', async () => {
    const asked: string[] = [];
    const made = collectorExporter(
      { endpoint: 'http://collector.example.net:4318', protocol: 'http/protobuf', headerSecret: 'COLLECTOR_TOKEN' },
      { redactor: new SecretRedactor(), hostWorkflowId: 'specRun' },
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

  it('redaction: an object met twice in one span is redacted in both places', () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', DUMMY_VALUE);
    const shared = { note: `the key ${DUMMY_VALUE}` };
    const span = { name: 'step', input: { first: shared, again: shared } } as unknown as AnySpan;
    const redacted = JSON.stringify(new SpanRedaction(redactor).process(span)?.input);
    expect(redacted).not.toContain(DUMMY_VALUE);
    expect(redacted.split('[secret: SPEC_VAULT_KEY]')).toHaveLength(3);
  });
});
