import { repositoryFilesContract } from './repository-files.contract.ts';
import { MemoryRepositoryFiles } from './repository-files.fixture.ts';

repositoryFilesContract('MemoryRepositoryFiles', () => ({ files: new MemoryRepositoryFiles(), folder: '/memory' }));
