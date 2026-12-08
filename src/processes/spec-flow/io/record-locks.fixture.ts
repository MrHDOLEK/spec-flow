import { AsyncLocalStorage } from 'node:async_hooks';
import type { RecordLocks } from './spec-flow-ports.ts';

function ignored(): void {}

class Turns {
  #last: Promise<void> = Promise.resolve();

  take<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#last.then(work);
    this.#last = turn.then(ignored, ignored);
    return turn;
  }
}

export class MemoryRecordLocks implements RecordLocks {
  readonly #notes = new Map<string, Turns>();
  readonly #board = new Turns();
  readonly #held = new AsyncLocalStorage<ReadonlySet<string>>();

  note<T>(path: string, work: () => Promise<T>): Promise<T> {
    const outer = this.#held.getStore() ?? new Set<string>();
    if (outer.has(path)) return work();
    const turns = this.#notes.get(path) ?? new Turns();
    this.#notes.set(path, turns);
    return turns.take(() => this.#held.run(new Set([...outer, path]), work));
  }

  board<T>(work: () => Promise<T>): Promise<T> {
    return this.#board.take(work);
  }
}
