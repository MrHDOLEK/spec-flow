const ABORT_CAUSES = ['hang-up', 'stall', 'usage-limit', 'execution-stop'] as const;

export type AbortCause = (typeof ABORT_CAUSES)[number];

export type TurnStop = { readonly kind: 'interrupt' } | { readonly kind: 'abort'; readonly by: AbortCause };

export type TurnEnd =
  | { readonly kind: 'ended'; readonly session: string; readonly text: string }
  | { readonly kind: 'parked'; readonly session: string; readonly waitingFor: readonly string[] }
  | { readonly kind: 'interrupted'; readonly session: string }
  | { readonly kind: 'stopped'; readonly session: string; readonly stop: string }
  | { readonly kind: 'context-limit'; readonly session: string; readonly handOff: 'written' | 'missing' | 'restart' }
  | { readonly kind: 'aborted'; readonly session: string; readonly by: AbortCause }
  | { readonly kind: 'failed'; readonly session: string; readonly reason: string };

const HANG_UP: TurnStop = { kind: 'abort', by: 'hang-up' };

function isAbortCause(by: unknown): by is AbortCause {
  return ABORT_CAUSES.some((cause) => cause === by);
}

function isTurnStop(reason: unknown): reason is TurnStop {
  if (typeof reason !== 'object' || reason === null) return false;
  const kind = (reason as { kind?: unknown }).kind;
  return kind === 'interrupt' || (kind === 'abort' && isAbortCause((reason as { by?: unknown }).by));
}

export function turnStopOf(signal: AbortSignal): TurnStop {
  return isTurnStop(signal.reason) ? signal.reason : HANG_UP;
}
