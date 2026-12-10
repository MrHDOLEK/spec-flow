import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PLACE_VARIABLES, standInUserFile } from '#adapters/settings-files/machine-places.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { SpanMeter } from '#bridges/trace-export';
import { standInObjects } from './run-claims.fixture.ts';
import { studioMastra } from '#command-line/start-up';
import { studioWiring } from '#command-line/start-up';

const NAMES = ['HOME', 'PATH', 'SPEC_FLOW_ROOT', 'SPEC_VAULT_KEY', ...PLACE_VARIABLES] as const;
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const cleanups: Array<() => Promise<void> | void> = [];
const STAND_IN_STUDIO_TOKEN = 'stand-in-studio-token';
const STAND_IN_TRACE_KEY = 'stand-in-trace-key';

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  for (const name of NAMES) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function studioHome(): void {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-studio-root-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  standInUserFile(home);
  const bin = join(home, 'bin');
  const calls = join(home, 'op.calls');
  mkdirSync(bin);
  mkdirSync(join(home, 'specs'));
  writeFileSync(join(bin, 'op'), `#!/bin/bash\necho "$*" >> '${calls}'\ncase "$*" in *SPEC_RUN_STUDIO_TOKEN) echo ${STAND_IN_STUDIO_TOKEN}; exit 0;; esac\necho "[ERROR] stand-in has no item" >&2\nexit 1\n`);
  chmodSync(join(bin, 'op'), 0o755);
  process.env.HOME = home;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  process.env.SPEC_FLOW_ROOT = join(home, 'specs');
  delete process.env.SPEC_VAULT_KEY;
  for (const name of PLACE_VARIABLES) delete process.env[name];
}

describe('studio root', { timeout: PROCESS_TEST_MS }, () => {
  it("telemetry: Studio's run wiring gets the record of Studio's span meter", async () => {
    studioHome();
    const meter = new SpanMeter(STAND_IN_TRACE_KEY);
    const records: unknown[] = [];
    const wiringOf: typeof studioWiring = (objects, env, cwd, record) => {
      records.push(record);
      return studioWiring(objects, env, cwd, record);
    };

    const mastra = await studioMastra({ objects: standInObjects(), env: process.env, meter, wiringOf });
    cleanups.push(() => mastra.shutdown());

    expect(records).toEqual([meter.record]);
  });
});
