import { ResourceScope } from '../../../lib/resource-scope/index.ts';
import { evolve } from '../reducers/index.ts';
import type { DeepReadonly, StateEvent } from '../values/index.ts';

export type HeldClaim = { release(): void };

export type AppliedEvents<State> = (event: StateEvent<State>) => void;

export class ExecutionScope<State extends object> {
  #state: State;
  readonly #save: (state: State) => Promise<void>;
  readonly #applied: AppliedEvents<State> | undefined;
  readonly #resources = new ResourceScope();

  constructor(state: State, save: (state: State) => Promise<void>, applied?: AppliedEvents<State>) {
    this.#state = state;
    this.#save = save;
    this.#applied = applied;
  }

  static async claimed<State extends object>(claim: HeldClaim, state: State, save: (state: State) => Promise<void>): Promise<ExecutionScope<State>> {
    const scope = new ExecutionScope(state, save);
    await scope.open(
      () => claim,
      (held) => held.release(),
    );
    return scope;
  }

  get state(): DeepReadonly<State> {
    return this.#state as DeepReadonly<State>;
  }

  apply(event: StateEvent<State>): void {
    this.#state = evolve(this.#state, event);
    this.#applied?.(event);
  }

  save(): Promise<void> {
    return this.#save(this.#state);
  }

  open<T>(make: () => T | Promise<T>, close: (resource: T) => void | Promise<void>): Promise<T> {
    return this.#resources.open(make, close);
  }

  close(): Promise<void> {
    return this.#resources.close();
  }
}
