import type { ViewRow } from './view-events.ts';

const TOOL_CALL_CHARACTERS = 80;

export const STARTED = 'started: session ';
export const ENDED = 'ended: cost ';

export type ContextUse = { usedTokens: number; limitTokens: number };

const WHITESPACE_RUN = /\s+/g;
const CONTEXT_WHAT = /^context: (\d+) of (\d+) tokens$/;
const SECOND = 1000;
const THOUSAND = 1000;

export function oneLine(text: string): string {
  return text.replace(WHITESPACE_RUN, ' ').trim();
}

export function shortText(text: string): string {
  return text.slice(0, TOOL_CALL_CHARACTERS);
}

export function toolCallText(name: string, input: unknown): string {
  return oneLine(`${name} ${JSON.stringify(input ?? {})}`);
}

export function costText(cost: number | undefined): string {
  return cost === undefined ? 'unknown' : `$${cost.toFixed(2)}`;
}

export function contextWhat(use: ContextUse): string {
  return `context: ${use.usedTokens} of ${use.limitTokens} tokens`;
}

export function contextOf(what: string): ContextUse | undefined {
  const found = CONTEXT_WHAT.exec(what);
  return found ? { usedTokens: Number(found[1]), limitTokens: Number(found[2]) } : undefined;
}

export function ageText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function tokensText(tokens: number): string {
  return tokens < THOUSAND ? String(tokens) : `${Math.round(tokens / THOUSAND)}k`;
}

export function rowWho(row: ViewRow): string {
  return row.lane ? [row.stage, row.lane].join('/') : row.stage;
}
