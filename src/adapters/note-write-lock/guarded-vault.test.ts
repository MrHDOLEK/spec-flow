import { documentsContract } from '../../core/process-engine/io/documents.contract.ts';
import { MemoryDocuments } from '../../core/process-engine/io/documents.fixture.ts';
import { guardedVault } from './guarded-vault.ts';

documentsContract('guardedVault on MemoryDocuments', () => guardedVault({ commands: new MemoryDocuments(), readTries: 1, retryMs: 0 }));
