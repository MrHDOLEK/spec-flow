import type { ExecutionEvent } from '../values/index.ts';

export type Evolve<State> = (state: State, event: ExecutionEvent) => State;
