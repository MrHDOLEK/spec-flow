export const WRITE_HAND_OFF = 'write_hand_off';

export type SessionStart = 'first' | 'go-on' | 'fresh';

export type ContextLimitEnd =
  | { kind: 'none' }
  | { kind: 'hand-off'; name: string; written: boolean; next: 'ask' | 'fresh' }
  | { kind: 'restart' };
