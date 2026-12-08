import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { recordLocksContract } from '../../processes/spec-flow/io/record-locks.contract.ts';
import { boardLockPath } from '../../processes/spec-flow/values/index.ts';
import { recordLocks } from './record-locks.ts';

recordLocksContract('recordLocks', () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'record-locks-')));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return recordLocks('Manager', { path: boardLockPath(folder, 'Manager'), tries: 200, waitMs: 5, staleMinutes: 5 });
});
