import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { madeRunLockFolder, runLockReleased, runLockTaken } from '../../mastra/workflows/run-claim.ts';
import { processObjects } from './index.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('process objects', () => {
  it('the claims of the legacy engine land in the one registry of the process', () => {
    const objects = processObjects();
    const state = mkdtempSync(`${tmpdir()}/process-objects-`);
    folders.push(state);
    const folder = madeRunLockFolder(state, 'ZZ-1');
    runLockTaken(folder, 'token-1');

    const held = objects.registry.holds(folder);
    runLockReleased(folder, 'token-1');

    expect(held).toBe(true);
  });
});
