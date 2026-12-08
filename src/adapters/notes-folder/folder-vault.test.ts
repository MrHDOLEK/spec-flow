import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { documentsContract } from '../../core/process-engine/io/documents.contract.ts';
import { guardedVault } from '../note-write-lock/index.ts';
import { folderBackend } from './index.ts';

documentsContract('guardedVault on folderBackend', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'notes-folder-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const commands = folderBackend({ root: join(root, 'vault'), lock: { folder: join(root, 'locks'), vault: 'Manager', waitMs: 5 } });
  return guardedVault({ commands, readTries: 1, retryMs: 0 });
});
