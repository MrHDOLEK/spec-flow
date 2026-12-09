import type { RowStatus } from '../values/index.ts';

export type StatusFields = { readonly id: string; readonly status: RowStatus; readonly pid: number };

export type StatusFacts = {
  readonly ownPid: number;
  readonly claimed: (id: string) => boolean;
  readonly alive: (pid: number) => boolean;
};

export type LivenessFacts = Omit<StatusFacts, 'claimed'>;

const OVER: readonly RowStatus[] = ['success', 'ended'];

export function executionStatusOf(stored: StatusFields, facts: StatusFacts): RowStatus {
  if (stored.status !== 'running') return stored.status;
  const live = stored.pid === facts.ownPid ? facts.claimed(stored.id) : facts.alive(stored.pid);
  return live ? 'running' : 'interrupted';
}

export function executionHolds(stored: StatusFields, facts: StatusFacts): boolean {
  return !OVER.includes(executionStatusOf(stored, facts));
}

export function shownStatusOf(stored: StatusFields, facts: LivenessFacts): RowStatus {
  if (stored.status !== 'running' || stored.pid === facts.ownPid) return stored.status;
  return facts.alive(stored.pid) ? 'running' : 'interrupted';
}
