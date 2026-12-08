import type { ProgressEvent } from '../core/process-engine/values/index.ts';
import { localTime } from '../lib/clock/index.ts';
import { type StreamEvent, toolCalls } from '../adapters/coding-agent/index.ts';

export const TOOL_CALL_CHARACTERS = 80;

export const STARTED = 'started: session ';
export const ENDED = 'ended: cost ';

const SHORT_KINDS = ['tool: ', 'text: ', 'result: '];

const WHITESPACE_RUN = /\s+/g;
const CONTEXT_WHAT = /^context: (\d+) of (\d+) tokens$/;
const COST_WHAT = /^ended: cost \$(\d+(?:\.\d+)?)$/;
const PROGRESS_LINE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([^\s/]+)(?:\/(\S+))? (\S+): (.*)$/;

export type ReadLine = { at: Date; actor: string; slice?: string; step: string; what: string };

export type ContextUse = { usedTokens: number; limitTokens: number };

export function oneLine(text: string): string {
  return text.replace(WHITESPACE_RUN, ' ').trim();
}

export function progressLine(event: ProgressEvent): string {
  const who = event.slice ? `${event.actor}/${event.slice}` : event.actor;
  return `${localTime(event.at, true)} ${who} ${event.step || '-'}: ${oneLine(event.what)}`;
}

export function toolCallText(name: string, input: unknown): string {
  return oneLine(`${name} ${JSON.stringify(input ?? {})}`);
}

export function shortText(text: string): string {
  return text.slice(0, TOOL_CALL_CHARACTERS);
}

export function shortWhat(what: string): string {
  const kind = SHORT_KINDS.find((prefix) => what.startsWith(prefix));
  return kind === undefined ? what : `${kind}${shortText(what.slice(kind.length))}`;
}

export function readProgressLine(line: string): ReadLine | undefined {
  const found = PROGRESS_LINE.exec(line);
  if (!found) return undefined;
  const [, year, month, day, hours, minutes, seconds, actor = '', slice, step = '', what = ''] = found;
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
  return slice === undefined ? { at, actor, step, what } : { at, actor, slice, step, what };
}

export function contextWhat(use: ContextUse): string {
  return `context: ${use.usedTokens} of ${use.limitTokens} tokens`;
}

export function contextOf(what: string): ContextUse | undefined {
  const found = CONTEXT_WHAT.exec(what);
  return found ? { usedTokens: Number(found[1]), limitTokens: Number(found[2]) } : undefined;
}

export function costOf(what: string): number | undefined {
  const found = COST_WHAT.exec(what);
  return found ? Number(found[1]) : undefined;
}

export function costText(cost: number | undefined): string {
  return cost === undefined ? 'unknown' : `$${cost.toFixed(2)}`;
}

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
