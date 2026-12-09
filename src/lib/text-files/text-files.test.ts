import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { NodeTextFiles } from './index.ts';
import { textFilesContract } from './text-files.contract.ts';
import { MemoryTextFiles } from './text-files.fixture.ts';

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'text-files-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

textFilesContract('NodeTextFiles', () => {
  const folder = temporaryFolder();
  return { files: new NodeTextFiles(), pathOf: (name) => join(folder, name) };
});

textFilesContract('MemoryTextFiles', () => ({ files: new MemoryTextFiles(), pathOf: (name) => `/memory/${name}` }));
