import { executionStoreOf } from '#engine/api';
import type { ExecutionStoreFactory } from '#engine/storage';
import type { RunStore } from '../storage/index.ts';
import { specFlow } from './spec-flow.definition.ts';

export function runStoreOf(stores: ExecutionStoreFactory): RunStore {
  return executionStoreOf(specFlow, stores);
}
