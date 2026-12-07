import { executionStoreContract } from './execution-store.contract.ts';
import { MemoryExecutionStores } from './execution-store.fixture.ts';

executionStoreContract('MemoryExecutionStores', () => new MemoryExecutionStores());
