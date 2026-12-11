import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { progressLogPath } from '#adapters/progress-log-file';
import { processObjects } from './process-objects.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { processWiring } from './process-wiring.root.ts';
import { RunPrinters } from './run-printers.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchHome(): { home: string; cwd: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-printers-')));
  folders.push(root);
  const home = join(root, 'home');
  const cwd = join(root, 'repo');
  for (const folder of [join(home, '.config', 'spec-run'), cwd]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n${standInMachineText(home)}`);
  return { home, cwd };
}

describe('run printers', { timeout: PROCESS_TEST_MS }, () => {
  it("logged lines: a spec's logged line goes through the printer that progress made for that spec, and the terminal gets nothing", async () => {
    const { home, cwd } = scratchHome();
    const printers = new RunPrinters();
    const printed: string[] = [];
    const wiring = await processWiring({ objects: processObjects(), redactor: new SecretRedactor(), home, env: { HOME: home }, cwd, print: (line) => printed.push(line), printers });
    wiring.progress('ZZ-4');
    const log = progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4');

    printers.logged('ZZ-4', 'desk', 'sandbox: host (the machine setting sandbox.kind)');
    printers.logged('ZZ-5', 'desk', 'a spec with no printer');

    expect(printed).toEqual([]);
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} desk -: log: sandbox: host \(the machine setting sandbox\.kind\)\n$/);
    expect(wiring.printers).toBe(printers);
  });
});
