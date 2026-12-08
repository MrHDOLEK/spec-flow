import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { repositoryFilesContract } from '../../processes/spec-flow/io/repository-files.contract.ts';
import { DiskRepositoryFiles } from './repository-files.ts';

repositoryFilesContract('DiskRepositoryFiles', () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'repository-files-')));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return { files: new DiskRepositoryFiles(), folder };
});
