import { type ContextMeter, meterTokens, nestedAgentCall } from '../../core/process-engine/operators/index.ts';
import type { StreamEvent } from './actor-stream.ts';

const COMPACT_BOUNDARY = 'compact_boundary';

type ClaudeMessage = { id?: unknown; model?: unknown; usage?: Record<string, unknown> };
type ModelUsage = Record<string, { contextWindow?: unknown }>;

function claudeContextInUse(usage: Record<string, unknown>): number {
  return meterTokens(usage.input_tokens) + meterTokens(usage.cache_read_input_tokens) + meterTokens(usage.cache_creation_input_tokens);
}

function resultWindows(event: StreamEvent): Record<string, number> {
  const usage = event.modelUsage;
  if (typeof usage !== 'object' || usage === null) return {};
  return Object.fromEntries(
    Object.entries(usage as ModelUsage)
      .map(([model, entry]): [string, number] => [model, meterTokens(entry?.contextWindow)])
      .filter(([, window]) => window > 0),
  );
}

export function compactedTokens(event: StreamEvent): number | undefined {
  if (event.type !== 'system' || event.subtype !== COMPACT_BOUNDARY) return undefined;
  const metadata = event.compact_metadata as { pre_tokens?: unknown } | undefined;
  return meterTokens(metadata?.pre_tokens);
}

export function meterStream(meter: ContextMeter, event: StreamEvent): void {
  if (event.type === 'assistant') {
    if (nestedAgentCall(event.parent_tool_use_id)) return;
    const message = event.message as ClaudeMessage | undefined;
    if (!message?.usage) return;
    const id = typeof message.id === 'string' ? message.id : undefined;
    meter.measured(claudeContextInUse(message.usage), typeof message.model === 'string' ? message.model : undefined, id);
    return;
  }
  if (event.type === 'result') {
    meter.windowsSeen(resultWindows(event));
    return;
  }
  if (compactedTokens(event) !== undefined) meter.restart();
}
