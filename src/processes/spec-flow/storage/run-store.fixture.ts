import { MemoryExecutionStores } from '../../../core/process-engine/storage/execution-store.fixture.ts';
import { type RunStore, runStoreOf } from './index.ts';

export function memoryRunStore(): RunStore {
  return runStoreOf(new MemoryExecutionStores());
}
