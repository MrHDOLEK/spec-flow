import type { RunStatus } from '../values/index.ts';

export type StoredExecution = {
  readonly id: string;
  readonly key: string;
  readonly status: RunStatus;
  readonly pid: number;
  readonly data: string;
};

export type StateCodec<State> = {
  readonly encode: (state: State) => StoredExecution;
  readonly decode: (data: string) => State;
};

export type ExecutionStore<State> = {
  latest(key: string): Promise<State | undefined>;
  save(state: State): Promise<void>;
  every(): Promise<readonly State[]>;
};

export type ExecutionStoreFactory = {
  open<State>(table: string, codec: StateCodec<State>): ExecutionStore<State>;
};
