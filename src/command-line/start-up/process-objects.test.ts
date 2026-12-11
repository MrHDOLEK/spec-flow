import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { standInUserFile } from '#adapters/settings-files/machine-places.fixture.ts';
import { lockPathOf } from '#engine/values';
import { processObjects, runClaims } from './index.ts';
import { servedRuns } from './serve.root.ts';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function scratch(): string {
  const folder = mkdtempSync(`${tmpdir()}/process-objects-`);
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

describe('process objects', () => {
  it('the run claims land in the one registry of the process', () => {
    const objects = processObjects();
    const state = scratch();
    const { opening } = runClaims(objects, state);
    const lock = lockPathOf(state, 'ZZ-1');
    opening.take(lock, 'token-1');

    const held = objects.registry.holds(lock);
    opening.release(lock, 'token-1');

    expect(held).toBe(true);
  });

  it('the served executions of serve and the claims of its wiring share the one registry of the process', async () => {
    const objects = processObjects();
    const home = scratch();
    standInUserFile(home);
    const { wiring, served } = await servedRuns(objects, { home, cwd: home, env: { HOME: home }, questionMinutes: 1 });
    cleanups.push(() => wiring.stores.close());
    const lock = lockPathOf(wiring.stateFolder, 'ZZ-1');
    let reserved = false;

    wiring.claims.opening.take(lock, 'token-1');
    await served.starting('host-1', async () => {
      reserved = objects.registry.reserved('host-1');
    });
    const held = objects.registry.holds(lock);
    wiring.claims.opening.release(lock, 'token-1');

    expect({ held, reserved }).toEqual({ held: true, reserved: true });
  });
});
