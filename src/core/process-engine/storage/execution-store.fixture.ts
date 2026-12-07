import type { ExecutionStore, ExecutionStoreFactory, StateCodec, StoredExecution } from './index.ts';

type TableRows = Map<string, StoredExecution>;

class MemoryExecutionStore<State> implements ExecutionStore<State> {
  readonly #rows: TableRows;
  readonly #codec: StateCodec<State>;

  constructor(rows: TableRows, codec: StateCodec<State>) {
    this.#rows = rows;
    this.#codec = codec;
  }

  async latest(key: string): Promise<State | undefined> {
    const newest = [...this.#rows.values()].filter((row) => row.key === key).at(-1);
    return newest === undefined ? undefined : this.#codec.decode(newest.data);
  }

  async save(state: State): Promise<void> {
    const row = this.#codec.encode(state);
    this.#rows.delete(row.id);
    this.#rows.set(row.id, row);
  }

  async every(): Promise<readonly State[]> {
    return [...this.#rows.values()].map((row) => this.#codec.decode(row.data));
  }
}

export class MemoryExecutionStores implements ExecutionStoreFactory {
  readonly #tables = new Map<string, TableRows>();

  open<State>(table: string, codec: StateCodec<State>): ExecutionStore<State> {
    const rows = this.#tables.get(table) ?? new Map<string, StoredExecution>();
    this.#tables.set(table, rows);
    return new MemoryExecutionStore(rows, codec);
  }
}
