import { recordLocksContract } from './record-locks.contract.ts';
import { MemoryRecordLocks } from './record-locks.fixture.ts';

recordLocksContract('MemoryRecordLocks', () => new MemoryRecordLocks());
