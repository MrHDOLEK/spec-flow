import type { Answerer } from '../values/index.ts';

export type StopNames = { readonly known: readonly string[]; readonly agentCalled: readonly string[] };

export type StopDecision =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'not-agent-called' }
  | { readonly kind: 'not-one-line' }
  | { readonly kind: 'suspend'; readonly line: string }
  | { readonly kind: 'listed'; readonly line: string };

const ONE_LINE = /^[^\n\r]*$/;

export function stopDecision(names: StopNames, name: string, line: string, answerer: Answerer): StopDecision {
  if (!names.known.includes(name)) return { kind: 'unknown' };
  if (!names.agentCalled.includes(name)) return { kind: 'not-agent-called' };
  if (line.trim() === '' || !ONE_LINE.test(line)) return { kind: 'not-one-line' };
  return { kind: answerer.kind === 'agent-lists' ? 'listed' : 'suspend', line: line.trim() };
}
