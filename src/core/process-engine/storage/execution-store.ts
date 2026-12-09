import type { RowStatus } from '../values/index.ts';

export type StoredExecution = {
  readonly id: string;
  readonly key: string;
  readonly status: RowStatus;
  readonly pid: number;
  readonly data: string;
};

export type StateCodec<State> = {
  encode(state: State): StoredExecution;
  decode(data: string): State;
};

export type ExecutionStorage<State> = { readonly table: string; readonly codec: StateCodec<State> };

export type ExecutionStore<State> = {
  latest(key: string): Promise<State | undefined>;
  save(state: State): Promise<void>;
  every(): Promise<readonly State[]>;
};

export type ExecutionStoreFactory = {
  open<State>(table: string, codec: StateCodec<State>): ExecutionStore<State>;
};

export function storeIn<State>(stores: ExecutionStoreFactory, storage: ExecutionStorage<State>): ExecutionStore<State> {
  return stores.open(storage.table, storage.codec);
}
