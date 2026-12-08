export const WRITE_HAND_OFF = 'write_hand_off';

export type SessionStart = 'first' | 'go-on' | 'fresh';

export type ContextLimitEnd =
  | { kind: 'none' }
  | { kind: 'hand-off'; name: string; written: boolean; next: 'ask' | 'fresh' }
  | { kind: 'restart' };

export type ReachedLimit = Exclude<ContextLimitEnd, { kind: 'none' }>;

export function handOffMarkOf(limit: ReachedLimit): 'written' | 'missing' | 'restart' {
  if (limit.kind === 'restart') return 'restart';
  return limit.written ? 'written' : 'missing';
}
