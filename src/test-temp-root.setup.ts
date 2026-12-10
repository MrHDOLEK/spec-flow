import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { guardRoot, ROOT_PREFIX, sweepSiblings, writeOwnerMark } from './leaked-processes.fixture.ts';

const GUARD_HOOK_MS = 30_000;

const outerTmpdir = process.env.TMPDIR;
const root = mkdtempSync(join(tmpdir(), ROOT_PREFIX));
process.env.TMPDIR = root;
await writeOwnerMark(root, process.pid);
await sweepSiblings(root);

afterAll(async () => {
  if (outerTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = outerTmpdir;
  await guardRoot(root);
}, GUARD_HOOK_MS);
