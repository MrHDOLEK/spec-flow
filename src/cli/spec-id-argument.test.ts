import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from './cli-command.ts';
import { command as status } from './status.ts';
import { watchProgress } from './watch.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function untouchedDeps(): CliDeps {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-spec-id-'));
  folders.push(home);
  const untouched = () => {
    throw new Error('a bad spec ID reached the run store or the flow record');
  };
  return { env: { HOME: home }, print: () => {}, warn: () => {}, store: untouched, flow: { record: untouched } } as unknown as CliDeps;
}

describe('spec ID', () => {
  it('spec ID: status refuses an ID that is not of the spec ID form, before the store or the record', async () => {
    await expect(status.run(['ZZ', '--history'], untouchedDeps())).rejects.toThrow('status: bad spec ID: ZZ');
  });

  it('spec ID: watch refuses an ID that is not of the spec ID form, before it reads a progress log', async () => {
    const stopped = AbortSignal.abort();
    await expect(watchProgress(untouchedDeps(), ['../ZZ-1'], stopped, 10)).rejects.toThrow('watch: bad spec ID: ../ZZ-1');
  });
});
