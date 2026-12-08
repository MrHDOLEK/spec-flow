import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { processVaultCommands, vaultFlowParts } from '../command-line/start-up/index.ts';
import { loadConfiguration } from '../adapters/settings-files/index.ts';
import { vaultScene } from './workflows/vault-scene.fixture.ts';
import type { RunMeterSink } from '../core/process-engine/io/index.ts';
import { studioWiring } from './studio-wiring.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';

describe('studio wiring', { timeout: PROCESS_TEST_MS }, () => {
  it('studio: under a folder configuration Studio opens the record from the notes folder, with no vault key', async () => {
    const s = vaultScene();
    try {
      mkdirSync(join(s.home, '.config', 'spec-run'), { recursive: true });
      writeFileSync(join(s.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${s.vault}\n`);
      s.parts = (cwd = s.repo) => vaultFlowParts({ commands: processVaultCommands({ env: s.env, cwd, key: async () => '', configuration: () => loadConfiguration({ home: s.home, cwd, env: s.env }).configuration }), cwd, env: s.env, retryMs: 0, lockWaitMs: 20 });
      expect((await s.cli(['board', 'init'])).code).toBe(0);
      expect((await s.cli(['new', 'ZZ-1', 'Print', 'the', 'date'])).code).toBe(0);
      const env = { ...s.env, PATH: '/usr/bin:/bin' };
      const wiring = studioWiring(env, s.repo);
      try {
        expect(wiring.notesBackend).toBe('folder');
        const record = await wiring.record('ZZ-1');
        expect((await record.spec()).id).toBe('ZZ-1');
      } finally {
        wiring.store.close();
      }
    } finally {
      s.cleanUp();
    }
  });

  it("studio: the run wiring hands each context reading to Studio's span meter", () => {
    const s = vaultScene();
    try {
      const record: RunMeterSink = () => {};
      const wiring = studioWiring({ ...s.env, PATH: '/usr/bin:/bin' }, s.repo, record);
      try {
        expect(wiring.meter).toBe(record);
      } finally {
        wiring.store.close();
      }
    } finally {
      s.cleanUp();
    }
  });
});
