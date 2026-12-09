import type { LockPolicy } from '../../../lib/folder-lock/index.ts';
import { executionHolds, executionStatusOf, shownStatusOf, type StatusFacts, type StatusFields } from '../reducers/index.ts';
import { firstRefusal, type Guard } from '../rules/index.ts';
import type { OpeningRefusal, RowStatus } from '../values/index.ts';
import type { EngineConfig } from './engine-config.ts';
import type { ExecutionRegistry } from './execution-registry.ts';

export type OpeningKind = 'start' | 'resume';

export type OpeningRequest = {
  readonly key: string;
  readonly lockPath: string;
  readonly kind: OpeningKind;
  readonly newId: string;
};

export type ClaimedOpening<Row> = { readonly kind: 'claimed'; readonly id: string; readonly previous: Row | undefined; release(): void };

export type OpeningAnswer<Row> = ClaimedOpening<Row> | { readonly kind: 'refused'; readonly refusal: OpeningRefusal };

export type StoredRows<Row> = { latest(key: string): Promise<Row | undefined> };

export type OpeningParts<Row> = {
  readonly fields: (row: Row) => StatusFields;
  readonly registry: ExecutionRegistry;
  readonly locks: EngineConfig['locks'];
  readonly policy: LockPolicy;
  readonly ownPid: number;
  readonly alive: (pid: number) => boolean;
};

const RESUMABLE: readonly RowStatus[] = ['suspended', 'interrupted'];

const RESUMES_FROM: readonly RowStatus[] = [...RESUMABLE, 'failed'];

function refused<Row>(refusal: OpeningRefusal): OpeningAnswer<Row> {
  return { kind: 'refused', refusal };
}

export class ExecutionOpening<Row> {
  readonly #parts: OpeningParts<Row>;

  constructor(parts: OpeningParts<Row>) {
    this.#parts = parts;
  }

  take(lockPath: string, token: string): boolean {
    const { registry, locks, policy } = this.#parts;
    if (registry.holds(lockPath) || !locks.tryTake(lockPath, policy, token)) return false;
    registry.claim(lockPath, token);
    return true;
  }

  release(lockPath: string, token: string): void {
    this.#parts.registry.release(lockPath, token);
    this.#parts.locks.release(lockPath, token);
  }

  statusOf(row: Row): RowStatus {
    return executionStatusOf(this.#parts.fields(row), this.statusFacts());
  }

  holds(row: Row): boolean {
    return executionHolds(this.#parts.fields(row), this.statusFacts());
  }

  shownStatus(row: Row): RowStatus {
    return shownStatusOf(this.#parts.fields(row), this.statusFacts());
  }

  async claim(rows: StoredRows<Row>, request: OpeningRequest): Promise<OpeningAnswer<Row>> {
    const seen = await rows.latest(request.key);
    const seenStatus = seen === undefined ? undefined : this.statusOf(seen);
    const id = request.kind === 'resume' && seen !== undefined ? this.#parts.fields(seen).id : request.newId;
    if (!this.take(request.lockPath, id)) return refused({ kind: 'held' });
    let held = true;
    const release = (): void => {
      if (!held) return;
      held = false;
      this.release(request.lockPath, id);
    };
    const previous = await rows.latest(request.key);
    const status = this.#sameRow(seen, previous) ? seenStatus : previous && this.statusOf(previous);
    const refusal = this.#refusalOf(request.kind, status, previous, id);
    if (refusal !== undefined) {
      release();
      return refused(refusal);
    }
    return { kind: 'claimed', id, previous, release };
  }

  admit<Facts>(claim: ClaimedOpening<Row>, guards: readonly Guard<Facts>[], facts: Facts): OpeningRefusal | undefined {
    const reason = firstRefusal(guards, facts);
    if (reason === undefined) return undefined;
    claim.release();
    return { kind: 'guard', reason };
  }

  statusFacts(): StatusFacts {
    const { registry, ownPid, alive } = this.#parts;
    return { ownPid, alive, claimed: (id) => registry.claimed(id) };
  }

  #sameRow(seen: Row | undefined, now: Row | undefined): boolean {
    const { fields } = this.#parts;
    if (seen === undefined || now === undefined) return seen === now;
    return fields(seen).id === fields(now).id && fields(seen).status === fields(now).status;
  }

  #refusalOf(kind: OpeningKind, status: RowStatus | undefined, previous: Row | undefined, id: string): OpeningRefusal | undefined {
    if (status === 'running') return { kind: 'held' };
    if (kind === 'start' && status !== undefined && RESUMABLE.includes(status)) return { kind: 'resumable', status };
    if (kind === 'resume' && (status === undefined || !RESUMES_FROM.includes(status))) return { kind: 'nothing-to-resume' };
    if (kind === 'resume' && (previous === undefined ? undefined : this.#parts.fields(previous).id) !== id) return { kind: 'another-started' };
    return undefined;
  }
}
