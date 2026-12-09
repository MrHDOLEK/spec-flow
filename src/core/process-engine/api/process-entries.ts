import type { Clock } from '#lib/clock';
import type { Locks } from '#lib/folder-lock';
import type { HumanChannel } from '../io/index.ts';
import type { ExecutionRegistry } from '../runtime/index.ts';
import { type ExecutionStore, type ExecutionStoreFactory, storeIn } from '../storage/index.ts';
import type { EngineResult, SettingsShape } from '../values/index.ts';
import type { ProcessDefinition } from './process-composer.ts';

export type ProcessEntryParts = {
  readonly stores: ExecutionStoreFactory;
  readonly registry: ExecutionRegistry;
  readonly locks: Locks;
  readonly clock: Clock;
  readonly ownPid: number;
  readonly stateFolder: string;
  readonly human: HumanChannel;
  readonly print: (line: string) => void;
  readonly signal: AbortSignal;
};

export type ProcessEntry = (subject: string, parts: ProcessEntryParts) => Promise<EngineResult>;

type StoredDefinition<State> = Pick<ProcessDefinition<unknown, unknown, SettingsShape, State>, 'name' | 'state'>;

export function executionStoreOf<State>(definition: StoredDefinition<State>, stores: ExecutionStoreFactory): ExecutionStore<State> {
  if (definition.state === undefined) throw new Error(`the process ${definition.name} names no table for its executions`);
  return storeIn(stores, definition.state);
}
