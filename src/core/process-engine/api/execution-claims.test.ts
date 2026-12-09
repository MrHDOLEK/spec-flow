import { describe, expect, it } from 'vitest';
import type { LockPolicy, Locks } from '../../../lib/folder-lock/index.ts';
import type { RowStatus } from '../values/index.ts';
import { claimExecution, ExecutionRegistry, executionClaims } from './index.ts';

type Row = { readonly id: string; readonly status: RowStatus; readonly pid: number };

class TakenNames implements Locks {
  readonly taken: string[] = [];

  tryTake(name: string): boolean {
    this.taken.push(name);
    return true;
  }

  release(): void {}

  hold<T>(_name: string, _policy: LockPolicy, _token: string, work: () => Promise<T>): Promise<T> {
    return work();
  }
}

const POLICY = { busy: (name: string) => new Error(name) } as unknown as LockPolicy;

const NO_ROWS = { latest: async (): Promise<Row | undefined> => undefined };

describe('execution claims', () => {
  it('claims a key under its lock in the lock folder, with the id the claims give a new execution', async () => {
    const locks = new TakenNames();
    const claims = executionClaims<Row>({
      fields: (row) => row,
      registry: new ExecutionRegistry(),
      locks,
      policy: POLICY,
      ownPid: 7,
      alive: () => false,
      lockFolder: '/state',
      newId: (key) => `${key}-new`,
    });

    const answer = await claimExecution(claims, NO_ROWS, 'K-1', 'start');

    expect({ kind: answer.kind, id: answer.kind === 'claimed' ? answer.id : undefined, taken: locks.taken }).toEqual({
      kind: 'claimed',
      id: 'K-1-new',
      taken: ['/state/locks/K-1.lock'],
    });
  });
});
