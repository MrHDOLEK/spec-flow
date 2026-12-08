import { ResourceScope } from '../../../lib/resource-scope/index.ts';

export type HeldClaim = { release(): void };

export class ExecutionScope<State> {
  readonly state: State;
  readonly #save: (state: State) => Promise<void>;
  readonly #resources = new ResourceScope();

  constructor(state: State, save: (state: State) => Promise<void>) {
    this.state = state;
    this.#save = save;
  }

  static async claimed<State>(claim: HeldClaim, state: State, save: (state: State) => Promise<void>): Promise<ExecutionScope<State>> {
    const scope = new ExecutionScope(state, save);
    await scope.open(
      () => claim,
      (held) => held.release(),
    );
    return scope;
  }

  save(): Promise<void> {
    return this.#save(this.state);
  }

  open<T>(make: () => T | Promise<T>, close: (resource: T) => void | Promise<void>): Promise<T> {
    return this.#resources.open(make, close);
  }

  close(): Promise<void> {
    return this.#resources.close();
  }
}
