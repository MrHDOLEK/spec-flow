import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from './cli-command.ts';
import { command as installCommand } from './install.ts';
import { installPath } from '../../lib/install-root/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function emptyHome(): string {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-machine-'));
  roots.push(root);
  const home = join(root, 'home');
  mkdirSync(home);
  return home;
}

type InstallStandIn = { deps: CliDeps; installs: { check: boolean }[]; err: string[] };

function installStandIn(env: Record<string, string>, complete: boolean): InstallStandIn {
  const installs: { check: boolean }[] = [];
  const err: string[] = [];
  const deps = {
    env,
    print: () => {},
    warn: (line: string) => err.push(line),
    installMachine: async (options: { check: boolean }) => {
      installs.push(options);
      return complete;
    },
  };
  return { deps: deps as unknown as CliDeps, installs, err };
}

describe('install', () => {
  it('machine setup: spec-run install --check asks the install service for a check, and exits 1 while a part is missing', async () => {
    const standIn = installStandIn({}, false);

    const code = await installCommand.run(['--check'], standIn.deps);

    expect({ code, installs: standIn.installs }).toEqual({ code: 1, installs: [{ check: true }] });
  });

  it('machine setup: spec-run install exits 0 when the install service completes every part', async () => {
    const standIn = installStandIn({}, true);

    const code = await installCommand.run([], standIn.deps);

    expect({ code, installs: standIn.installs }).toEqual({ code: 0, installs: [{ check: false }] });
  });

  it('machine setup: spec-run install is refused inside an actor', async () => {
    const standIn = installStandIn({ SPEC_RUN_ACTOR: 'developer' }, true);

    const code = await installCommand.run([], standIn.deps);

    expect({ code, installs: standIn.installs, err: standIn.err }).toEqual({ code: 1, installs: [], err: ['install: refused inside an actor (SPEC_RUN_ACTOR=developer)'] });
  });

  it('machine setup: the TypeScript install names the launcher for --uninstall-nvm', async () => {
    const standIn = installStandIn({}, true);

    const code = await installCommand.run(['--uninstall-nvm'], standIn.deps);

    expect(code).toBe(2);
    expect(standIn.err.join('\n')).toContain('spec-run install --uninstall-nvm');
  });

  it('machine setup: the spec-run process checks the machine of its HOME, and exits 1 while a part is missing', { timeout: PROCESS_TEST_MS }, () => {
    const home = emptyHome();
    const env = { HOME: home, PATH: '/usr/bin:/bin', SPEC_RUN_MANAGED_SETTINGS: join(home, 'none') };

    const ran = spawnSync(process.execPath, [installPath('src', 'cli.ts'), 'install', '--check'], { env, cwd: home, encoding: 'utf8' });

    expect(ran.status).toBe(1);
    expect(ran.stdout.split('\n').map((line) => line.split(':')[0])).toContain('configuration');
    expect(existsSync(join(home, '.config'))).toBe(false);
  });
});
