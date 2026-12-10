import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { vaultScene } from './vault-scene.fixture.ts';
import type { MeterSink } from '#engine/io';
import { studioWiring } from '#command-line/start-up';
import { standInObjects } from './run-claims.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';

describe('studio wiring', { timeout: PROCESS_TEST_MS }, () => {
  it('studio: under a folder configuration Studio opens the record from the notes folder, with no vault key', async () => {
    const s = vaultScene();
    try {
      mkdirSync(join(s.home, '.config', 'spec-run'), { recursive: true });
      writeFileSync(join(s.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${s.vault}\n${standInMachineText(s.home)}`);
      expect((await s.cli(['board', 'init'])).code).toBe(0);
      expect((await s.cli(['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date'])).code).toBe(0);
      const env = { ...s.env, PATH: '/usr/bin:/bin' };
      const wiring = await studioWiring(standInObjects(), env, s.repo);
      try {
        expect(wiring.notesBackend).toBe('folder');
        const record = await wiring.record('ZZ-1');
        expect((await record.spec()).id).toBe('ZZ-1');
      } finally {
        wiring.stores.close();
      }
    } finally {
      s.cleanUp();
    }
  });

  it("studio: the run wiring hands each context reading to Studio's span meter", async () => {
    const s = vaultScene();
    try {
      const record: MeterSink = () => {};
      const wiring = await studioWiring(standInObjects(), { ...s.env, PATH: '/usr/bin:/bin' }, s.repo, record);
      try {
        expect(wiring.meter).toBe(record);
      } finally {
        wiring.stores.close();
      }
    } finally {
      s.cleanUp();
    }
  });
});
