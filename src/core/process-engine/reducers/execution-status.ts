import type { RunStatus } from '../values/index.ts';

export type StatusFields = { readonly id: string; readonly status: RunStatus; readonly pid: number };

export type StatusFacts = {
  readonly ownPid: number;
  readonly claimed: (id: string) => boolean;
  readonly alive: (pid: number) => boolean;
};

export function executionStatusOf(stored: StatusFields, facts: StatusFacts): RunStatus {
  if (stored.status !== 'running') return stored.status;
  const live = stored.pid === facts.ownPid ? facts.claimed(stored.id) : facts.alive(stored.pid);
  return live ? 'running' : 'interrupted';
}
