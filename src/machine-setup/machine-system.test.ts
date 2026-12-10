import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MACHINE_KEYS } from '#adapters/settings-files';
import { installPath } from '#lib/install-root';
import { knownPlaces } from './known-places.ts';
import { machineSystem } from './machine-system.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function osreleaseFile(text: string | undefined): string {
  const folder = mkdtempSync(join(tmpdir(), 'machine-system-'));
  folders.push(folder);
  const file = join(folder, 'osrelease');
  if (text !== undefined) writeFileSync(file, text);
  return file;
}

describe('machine places: the system from the platform and osrelease', () => {
  it.each([
    ['darwin', undefined, 'macos'],
    ['darwin', '5.15.167.4-microsoft-standard-WSL2\n', 'macos'],
    ['linux', '5.15.167.4-microsoft-standard-WSL2\n', 'wsl'],
    ['linux', '6.8.0-45-generic\n', 'linux'],
    ['linux', undefined, 'linux'],
  ] as const)('%s with the osrelease %j is %s', (platform, osrelease, system) => {
    const file = osreleaseFile(osrelease);

    const found = machineSystem(platform, file);

    expect(found).toBe(system);
  });

  it('reads the known places of each system from config/machine-places.yaml, one list per machine key', () => {
    const table = installPath('config', 'machine-places.yaml');

    const keys = (['macos', 'linux', 'wsl'] as const).map((system) => Object.keys(knownPlaces(table, system)));

    expect(keys).toEqual([[...MACHINE_KEYS], [...MACHINE_KEYS], [...MACHINE_KEYS]]);
  });
});
