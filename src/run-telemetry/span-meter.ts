import { type AnySpan, type MetricsContext, type SpanOutputProcessor, SpanType, type TracingOptions } from '@mastra/core/observability';
import type { RunMeterEvent } from '../core/process-engine/values/index.ts';

export const AGENT_ID_PREFIX = 'spec-run-';

export const CONTEXT_METRIC = 'spec_run_context_used_tokens';

export const CONTEXT_ATTRIBUTES = {
  used: 'contextUsedTokens',
  window: 'contextWindowTokens',
  limit: 'contextLimitTokens',
} as const;

export const SPEC_ID_METADATA = 'specRunSpecId';

type MetricsSource = () => MetricsContext | undefined;

export function agentTracingOptions(specId: string): TracingOptions {
  return { metadata: { [SPEC_ID_METADATA]: specId } };
}

function runKey(specId: string, owner: string): string {
  return JSON.stringify([specId, owner]);
}

function runKeyOf(span: AnySpan): string | undefined {
  const agent = span.findParent(SpanType.AGENT_RUN);
  const agentId = agent?.entityId;
  const specId: unknown = agent?.metadata?.[SPEC_ID_METADATA];
  if (!agentId?.startsWith(AGENT_ID_PREFIX) || typeof specId !== 'string') return undefined;
  return runKey(specId, agentId.slice(AGENT_ID_PREFIX.length));
}

export class SpanMeter implements SpanOutputProcessor {
  readonly name = 'spec-run-span-meter';
  readonly #latest = new Map<string, RunMeterEvent>();
  #metrics: MetricsSource = () => undefined;

  useMetrics(source: MetricsSource): void {
    this.#metrics = source;
  }

  readonly record = (event: RunMeterEvent): void => {
    this.#latest.set(runKey(event.specId, event.owner), event);
    const labels: Record<string, string> = { specId: event.specId, actor: event.actor, ...(event.slice ? { slice: event.slice } : {}) };
    this.#metrics()?.emit(CONTEXT_METRIC, event.usedTokens, labels);
  };

  process(span?: AnySpan): AnySpan | undefined {
    if (span?.type !== SpanType.MODEL_GENERATION) return span;
    const key = runKeyOf(span);
    const reading = key === undefined ? undefined : this.#latest.get(key);
    if (!reading) return span;
    const context: Record<string, number> = {
      [CONTEXT_ATTRIBUTES.used]: reading.usedTokens,
      [CONTEXT_ATTRIBUTES.window]: reading.windowTokens,
      [CONTEXT_ATTRIBUTES.limit]: reading.limitTokens,
    };
    span.attributes = { ...span.attributes, ...context } as typeof span.attributes;
    return span;
  }

  async shutdown(): Promise<void> {}
}
