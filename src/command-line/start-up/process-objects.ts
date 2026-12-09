import { type Clock, SystemClock } from '../../lib/clock/index.ts';
import { FolderLocks, type Locks } from '../../lib/folder-lock/index.ts';
import { ResourceScope } from '../../lib/resource-scope/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { ExecutionRegistry } from '../../core/process-engine/api/index.ts';
import type { LocalOpenedRun as OpenedRun } from './local-run-wiring.ts';

export type ProcessParts = { readonly registry: ExecutionRegistry<undefined, OpenedRun>; readonly clock: Clock; readonly locks: Locks };

export class ProcessObjects {
  readonly registry: ExecutionRegistry<undefined, OpenedRun>;
  readonly clock: Clock;
  readonly locks: Locks;
  readonly #closers = new ResourceScope();

  constructor(parts: ProcessParts) {
    this.registry = parts.registry;
    this.clock = parts.clock;
    this.locks = parts.locks;
  }

  load<T>(make: () => Promise<T>, close: (loaded: T) => void | Promise<void>): Promise<T> {
    return this.#closers.open(make, close);
  }

  close(): Promise<void> {
    return this.#closers.close();
  }
}

export function processObjects(): ProcessObjects {
  const clock = new SystemClock();
  return new ProcessObjects({ registry: new ExecutionRegistry<undefined, OpenedRun>(), clock, locks: new FolderLocks({ clock, alive, ownPid: process.pid }) });
}
