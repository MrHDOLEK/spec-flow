import { storeIn } from '#engine/storage';
import { MemoryExecutionStores } from '#engine/storage/execution-store.fixture.ts';
import { RUN_STORAGE, type RunStore } from './index.ts';

export function memoryRunStore(): RunStore {
  return storeIn(new MemoryExecutionStores(), RUN_STORAGE);
}
