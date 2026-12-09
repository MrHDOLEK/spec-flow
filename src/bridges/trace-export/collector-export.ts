import { randomBytes } from 'node:crypto';
import type { IMastraLogger } from '@mastra/core/logger';
import {
  type AnyExportedSpan,
  type InitExporterOptions,
  type ObservabilityExporter,
  type SpanErrorInfo,
  SpanType,
  type TracingEvent,
  TracingEventType,
} from '@mastra/core/observability';
import { OtelExporter } from '@mastra/otel-exporter';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { LivenessRow, LivenessSource } from '../../core/process-engine/io/index.ts';
import { CONTEXT_ATTRIBUTES } from './span-meter.ts';

function heartbeatRow(row: LivenessRow): object {
  const { subject, agentKey, ...rest } = row;
  return { specId: subject, owner: agentKey, ...rest };
}

export type OtlpSettings = { readonly endpoint: string; readonly protocol: 'http/protobuf' | 'http/json' | 'grpc'; readonly headerSecret?: string | undefined };

export type TelemetrySettings = { readonly otlp?: OtlpSettings | undefined; readonly heartbeatSeconds: number };

export const EVENT_METADATA = { event: 'specRunEvent', liveness: 'specRunLiveness', status: 'specRunStatus' } as const;

export const HEARTBEAT = 'heartbeat';

const SPAN_ID_BYTES = 8;
const TRACE_ID_BYTES = 16;
const MS_PER_SECOND = 1000;
const LOOPBACK_NAMES = new Set(['localhost', '[::1]']);
const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

const IDENTITY_ATTRIBUTES = [
  'conversationId',
  'toolCallId',
  'toolId',
  'toolType',
  'responseId',
  'responseModel',
  'resolvedVersionId',
  'model',
  'modelId',
  'provider',
  'agentId',
  'entryId',
  'workspaceId',
  'workspaceName',
  'sandboxProvider',
  'filesystemProvider',
  'mcpServer',
  'mcpMethod',
  'mcpProtocolVersion',
  'serverVersion',
  'clientName',
  'clientVersion',
  'processorExecutor',
  'processorPhase',
  'resultType',
  'operationType',
  'chunkType',
  'mappingType',
  'loopType',
  'sleepType',
  'skillName',
  'scorerId',
  'scorerName',
];
const STATUS_ATTRIBUTES = ['status', 'success', 'mocked', 'streaming', 'isContinued', 'finishReason', 'usageIncomplete', 'eventReceived', 'result'];
const TIME_ATTRIBUTES = ['completionStartTime', 'timeToFirstTokenMs', 'hookDurationMs', 'durationMs', 'waitDurationMs', 'timeoutMs', 'untilDate'];
const COUNT_ATTRIBUTES = [
  'usage',
  'internalUsage',
  'inputTokens',
  'embeddingTokens',
  'stepIndex',
  'maxSteps',
  'processorIndex',
  'messageCount',
  'skillCount',
  'sequenceNumber',
  'iteration',
  'totalIterations',
  'concurrency',
  'branchCount',
  'conditionCount',
  'conditionIndex',
];
const METADATA_ATTRIBUTES: ReadonlySet<string> = new Set([
  ...IDENTITY_ATTRIBUTES,
  ...STATUS_ATTRIBUTES,
  ...TIME_ATTRIBUTES,
  ...COUNT_ATTRIBUTES,
  ...Object.values(CONTEXT_ATTRIBUTES),
]);
const COST_ATTRIBUTE = 'costContext';
const COST_FIELDS: ReadonlySet<string> = new Set(['provider', 'model', 'estimatedCost', 'costUnit']);

const RUN_EVENT_KEYS = new Set<string>(Object.values(EVENT_METADATA));

const UNNAMED_ERROR = 'Error';

export function collectorRefusal(endpoint: string): string | undefined {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || LOOPBACK_NAMES.has(url.hostname) || LOOPBACK_V4.test(url.hostname)) return undefined;
  return `telemetry.otlp.endpoint ${url.origin}: spec-run refuses http:// to a host that is not local. Use https://`;
}

function kept(values: Record<string, unknown> | undefined, keep: (key: string) => boolean): Record<string, unknown> | undefined {
  return values && Object.fromEntries(Object.entries(values).filter(([key]) => keep(key)));
}

function metadataAttributes(attributes: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const named = kept(attributes, (key) => METADATA_ATTRIBUTES.has(key));
  const cost = attributes?.[COST_ATTRIBUTE];
  if (!named || typeof cost !== 'object' || cost === null) return named;
  return { ...named, [COST_ATTRIBUTE]: kept(cost as Record<string, unknown>, (key) => COST_FIELDS.has(key)) };
}

function errorClass(error: SpanErrorInfo | undefined): SpanErrorInfo | undefined {
  if (!error) return undefined;
  const kind = error.name ?? UNNAMED_ERROR;
  return { message: kind, name: kind, ...(error.id ? { id: error.id } : {}), ...(error.domain ? { domain: error.domain } : {}), ...(error.category ? { category: error.category } : {}) };
}

export function metadataOnly(span: AnyExportedSpan): AnyExportedSpan {
  return {
    ...span,
    input: undefined,
    output: undefined,
    inputPreview: undefined,
    outputPreview: undefined,
    requestContext: undefined,
    metadata: kept(span.metadata, (key) => RUN_EVENT_KEYS.has(key)),
    attributes: metadataAttributes(span.attributes as Record<string, unknown> | undefined),
    errorInfo: errorClass(span.errorInfo),
  } as AnyExportedSpan;
}

export type HostOutcome = { status: string; stop?: string };

export function lastEventName(outcome: HostOutcome): string {
  return outcome.status === 'suspended' ? `run suspended: ${outcome.stop}` : 'run ended';
}

function spanOutcome(span: AnyExportedSpan): HostOutcome {
  const output = (span.output ?? {}) as { status?: unknown; stop?: unknown };
  return { status: String(output.status ?? (span.errorInfo ? 'failed' : 'ended')), stop: String(output.stop) };
}

type EventPlace = { traceId: string; parentSpanId?: string };

type OpenRun = { traceId: string; workflowRunId: string | undefined };

function workflowRunIdOf(span: AnyExportedSpan): string | undefined {
  const runId: unknown = span.metadata?.runId;
  return typeof runId === 'string' ? runId : undefined;
}

function eventSpan(name: string, metadata: Record<string, string>, place: EventPlace): AnyExportedSpan {
  const now = new Date();
  return {
    id: randomBytes(SPAN_ID_BYTES).toString('hex'),
    traceId: place.traceId,
    ...(place.parentSpanId ? { parentSpanId: place.parentSpanId } : {}),
    name,
    type: SpanType.GENERIC,
    startTime: now,
    endTime: now,
    isEvent: true,
    isRootSpan: place.parentSpanId === undefined,
    metadata,
  } as AnyExportedSpan;
}

export type CollectorPlace = { redactor: Redactor; hostWorkflowId: string; headers?: Record<string, string> };

export class CollectorExporter implements ObservabilityExporter {
  readonly name = 'spec-run-collector';
  readonly #otel: OtelExporter;
  readonly #redactor: Redactor;
  readonly #hostWorkflowId: string;
  readonly #livenessTrace = randomBytes(TRACE_ID_BYTES).toString('hex');
  #heartbeat: NodeJS.Timeout | undefined;
  readonly #openRuns = new Map<string, OpenRun>();
  readonly #runOutcomes = new Map<string, HostOutcome>();
  #hangupOutcome: HostOutcome | undefined;

  constructor(settings: OtlpSettings, place: CollectorPlace) {
    const refusal = collectorRefusal(settings.endpoint);
    if (refusal) throw new Error(refusal);
    this.#redactor = place.redactor;
    this.#hostWorkflowId = place.hostWorkflowId;
    this.#otel = new OtelExporter({
      provider: { custom: { endpoint: settings.endpoint, protocol: settings.protocol, headers: place.headers ?? {} } },
      signals: { traces: true, logs: false },
      customSpanFormatter: metadataOnly,
    });
  }

  init(options: InitExporterOptions): void {
    this.#otel.init(options);
  }

  __setLogger(logger: IMastraLogger): void {
    this.#otel.__setLogger(logger);
  }

  onTracingEvent(event: TracingEvent): Promise<void> {
    return this.exportTracingEvent(event);
  }

  async exportTracingEvent(event: TracingEvent): Promise<void> {
    await this.#otel.exportTracingEvent(event);
    const span = event.exportedSpan;
    if (!span.isRootSpan || span.type !== SpanType.WORKFLOW_RUN || span.entityId !== this.#hostWorkflowId) return;
    const workflowRunId = workflowRunIdOf(span);
    if (event.type === TracingEventType.SPAN_STARTED) this.#openRuns.set(span.id, { traceId: span.traceId, workflowRunId });
    if (event.type !== TracingEventType.SPAN_ENDED || !this.#openRuns.delete(span.id)) return;
    const outcome = this.#markedOutcome(workflowRunId) ?? spanOutcome(span);
    if (workflowRunId !== undefined) this.#runOutcomes.delete(workflowRunId);
    await this.#send(lastEventName(outcome), { [EVENT_METADATA.status]: outcome.status }, { traceId: span.traceId, parentSpanId: span.id });
  }

  startHeartbeat(seconds: number, liveness: LivenessSource): void {
    this.stopHeartbeat();
    const beat = () => {
      const rows = liveness();
      void this.#send(HEARTBEAT, { [EVENT_METADATA.liveness]: JSON.stringify(rows.map(heartbeatRow)) }, { traceId: this.#livenessTrace });
    };
    beat();
    this.#heartbeat = setInterval(beat, seconds * MS_PER_SECOND);
    this.#heartbeat.unref();
  }

  stopHeartbeat(): void {
    clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }

  #send(name: string, data: Record<string, string>, place: EventPlace): Promise<void> {
    const shown = Object.fromEntries(Object.entries({ ...data, [EVENT_METADATA.event]: name }).map(([key, value]) => [key, this.#redactor.redact(value)]));
    return this.#otel.exportTracingEvent({ type: TracingEventType.SPAN_ENDED, exportedSpan: eventSpan(this.#redactor.redact(name), shown, place) });
  }

  flush(): Promise<void> {
    return this.#otel.flush();
  }

  hungUp(outcome: HostOutcome, workflowRunId?: string): void {
    if (workflowRunId === undefined) this.#hangupOutcome = outcome;
    else this.#runOutcomes.set(workflowRunId, outcome);
  }

  #markedOutcome(workflowRunId: string | undefined): HostOutcome | undefined {
    return (workflowRunId === undefined ? undefined : this.#runOutcomes.get(workflowRunId)) ?? this.#hangupOutcome;
  }

  async shutdown(): Promise<void> {
    this.stopHeartbeat();
    const marked = [...this.#openRuns].flatMap(([spanId, run]) => {
      const outcome = this.#markedOutcome(run.workflowRunId);
      return outcome ? [{ spanId, traceId: run.traceId, outcome }] : [];
    });
    for (const { spanId } of marked) this.#openRuns.delete(spanId);
    for (const { spanId, traceId, outcome } of marked) await this.#send(lastEventName(outcome), { [EVENT_METADATA.status]: outcome.status }, { traceId, parentSpanId: spanId });
    this.#runOutcomes.clear();
    await this.#otel.shutdown();
  }
}

export type CollectorSecrets = { secret(name: string): Promise<string> };

export async function collectorExporter(settings: OtlpSettings, place: Omit<CollectorPlace, 'headers'>, secrets: CollectorSecrets): Promise<CollectorExporter> {
  const refusal = collectorRefusal(settings.endpoint);
  if (refusal) throw new Error(refusal);
  if (!settings.headerSecret) return new CollectorExporter(settings, place);
  const token = (await secrets.secret(settings.headerSecret)).trim();
  place.redactor.remember(settings.headerSecret, token);
  return new CollectorExporter(settings, { ...place, headers: { authorization: `Bearer ${token}` } });
}
