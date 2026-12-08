import { type Clock, SystemClock } from '../../lib/clock/index.ts';
import { ResourceScope } from '../../lib/resource-scope/index.ts';
import type { ExecutionRegistry } from '../../core/process-engine/runtime/index.ts';
import type { OpenedRun } from '../../mastra/workflows/run-session.ts';
import { LIVE_RUNS } from '../../mastra/workflows/run-store.ts';

export type ProcessParts = { readonly registry: ExecutionRegistry<undefined, OpenedRun>; readonly clock: Clock };

export class ProcessObjects {
  readonly registry: ExecutionRegistry<undefined, OpenedRun>;
  readonly clock: Clock;
  readonly #closers = new ResourceScope();

  constructor(parts: ProcessParts) {
    this.registry = parts.registry;
    this.clock = parts.clock;
  }

  load<T>(make: () => Promise<T>, close: (loaded: T) => void | Promise<void>): Promise<T> {
    return this.#closers.open(make, close);
  }

  close(): Promise<void> {
    return this.#closers.close();
  }
}

export function processObjects(): ProcessObjects {
  return new ProcessObjects({ registry: LIVE_RUNS, clock: new SystemClock() });
}
