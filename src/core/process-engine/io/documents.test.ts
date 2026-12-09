import { documentsContract } from './documents.contract.ts';
import { MemoryDocuments } from './documents.fixture.ts';

documentsContract('MemoryDocuments', () => new MemoryDocuments());
