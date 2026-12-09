import { costText, ENDED, oneLine, toolCallText } from '../../core/process-engine/values/index.ts';
import { type StreamEvent, toolCalls } from './actor-stream.ts';

export function streamCost(event: StreamEvent): number | undefined {
  if (event.type !== 'result') return undefined;
  return typeof event.total_cost_usd === 'number' ? event.total_cost_usd : undefined;
}

export function streamToolCalls(event: StreamEvent): string[] {
  return toolCalls(event).map((call) => toolCallText(call.name, call.input));
}

function textParts(event: StreamEvent): string[] {
  if (event.type !== 'assistant') return [];
  const message = event.message as { content?: unknown } | undefined;
  const content = Array.isArray(message?.content) ? message.content : [];
  return content
    .filter((part): part is { type: 'text'; text: string } => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => oneLine(part.text))
    .filter((text) => text !== '');
}

export function streamProgress(event: StreamEvent): string[] {
  if (event.type === 'result') {
    const result = typeof event.result === 'string' ? oneLine(event.result) : '';
    return [...(result ? [`result: ${result}`] : []), `${ENDED}${costText(streamCost(event))}`];
  }
  return [...textParts(event).map((text) => `text: ${text}`), ...streamToolCalls(event).map((call) => `tool: ${call}`)];
}
