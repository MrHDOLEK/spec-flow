import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const outerTmpdir = process.env.TMPDIR;
const root = mkdtempSync(join(tmpdir(), 'spec-run-test-'));
process.env.TMPDIR = root;

afterAll(() => {
  if (outerTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = outerTmpdir;
  rmSync(root, { recursive: true, force: true });
});
