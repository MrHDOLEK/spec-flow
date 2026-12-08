import { describe, expect, it } from 'vitest';
import type { LockPolicy, Locks } from '../../../lib/folder-lock/index.ts';
import { agentAnswersOffDefaultBranch } from '../rules/index.ts';
import type { OpeningFacts, RunStatus } from '../values/index.ts';
import { ExecutionOpening, type OpeningAnswer } from './execution-opening.ts';
import { ExecutionRegistry } from './execution-registry.ts';

type Row = { readonly id: string; readonly status: RunStatus; readonly pid: number };

class HeldNames implements Locks {
  readonly #held = new Map<string, string>();

  tryTake(name: string, _policy: LockPolicy, token: string): boolean {
    if (this.#held.has(name)) return false;
    this.#held.set(name, token);
    return true;
  }

  release(name: string, token: string): void {
    if (this.#held.get(name) === token) this.#held.delete(name);
  }

  hold<T>(_name: string, _policy: LockPolicy, _token: string, work: () => Promise<T>): Promise<T> {
    return work();
  }
}

const POLICY = { busy: (name: string) => new Error(name) } as unknown as LockPolicy;

const NO_ROWS = { latest: async (): Promise<Row | undefined> => undefined };

function opening(): ExecutionOpening<Row> {
  return new ExecutionOpening<Row>({ fields: (row) => row, registry: new ExecutionRegistry(), locks: new HeldNames(), policy: POLICY, ownPid: 7, alive: () => false });
}

function claimed(answer: OpeningAnswer<Row>) {
  if (answer.kind !== 'claimed') throw new Error('the claim was refused');
  return answer;
}

const ON_MAIN: OpeningFacts = { agentsAnswer: true, branch: { branch: 'main', onDefault: true } };

describe('execution opening', () => {
  it('default branch guard: a policy where agents answer is refused on the default branch, and the refusal releases the claim', async () => {
    const opened = opening();
    const claim = claimed(await opened.claim(NO_ROWS, { key: 'K-1', lockPath: 'K-1.lock', kind: 'start', newId: 'first' }));

    const refusal = opened.admit(claim, [agentAnswersOffDefaultBranch], ON_MAIN);

    expect([refusal, opened.take('K-1.lock', 'second')]).toEqual([{ kind: 'guard', reason: 'agents answer only off the default branch: main is the default branch' }, true]);
  });
});
