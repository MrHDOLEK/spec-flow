import type { TurnEnd } from '../values/index.ts';

export type TurnFollowUp =
  | { readonly kind: 'asks-words'; readonly session: string }
  | { readonly kind: 'waits'; readonly session: string; readonly waitingFor: readonly string[] }
  | { readonly kind: 'meets-limit'; readonly session: string }
  | { readonly kind: 'ends'; readonly end: TurnEnd };

export function turnFollowUp(end: TurnEnd): TurnFollowUp {
  if (end.kind === 'interrupted') return { kind: 'asks-words', session: end.session };
  if (end.kind === 'parked') return { kind: 'waits', session: end.session, waitingFor: end.waitingFor };
  if (end.kind === 'context-limit') return { kind: 'meets-limit', session: end.session };
  return { kind: 'ends', end };
}
