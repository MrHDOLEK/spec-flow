export type TurnEnd =
  | { readonly kind: 'ended' }
  | { readonly kind: 'parked'; readonly session: string; readonly waitingFor: readonly string[] }
  | { readonly kind: 'interrupted'; readonly session: string }
  | { readonly kind: 'stopped'; readonly stop: string }
  | { readonly kind: 'context-limit'; readonly handOff: 'written' | 'missing' }
  | { readonly kind: 'aborted'; readonly by: 'hang-up' | 'stall' | 'usage-limit' | 'execution-stop' }
  | { readonly kind: 'failed'; readonly reason: string };
