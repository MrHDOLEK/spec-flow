import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from './cli-command.ts';
import { command as installCommand } from './install.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type EmptyMachine = { home: string; env: Record<string, string> };

function emptyMachine(): EmptyMachine {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-machine-'));
  roots.push(root);
  const home = join(root, 'home');
  mkdirSync(home);
  return { home, env: { HOME: home, PATH: '/usr/bin:/bin' } };
}

describe('install', { timeout: PROCESS_TEST_MS }, () => {
  it('machine setup: spec-run install --check prints each part, and exits 1 while a part is missing', async () => {
    const box = emptyMachine();
    const out: string[] = [];
    const err: string[] = [];
    const deps = { env: { ...box.env, SPEC_RUN_MANAGED_SETTINGS: join(box.home, 'none') }, cwd: box.home, print: (line: string) => out.push(line), warn: (line: string) => err.push(line) };
    expect(await installCommand.run(['--check'], deps as unknown as CliDeps)).toBe(1);
    expect(out.map((line) => line.split(':')[0])).toContain('configuration');
    expect(existsSync(join(box.home, '.config'))).toBe(false);
  });

  it('machine setup: spec-run install is refused inside an actor', async () => {
    const box = emptyMachine();
    const err: string[] = [];
    const deps = { env: { ...box.env, SPEC_RUN_ACTOR: 'developer' }, cwd: box.home, print: () => {}, warn: (line: string) => err.push(line) };
    expect(await installCommand.run([], deps as unknown as CliDeps)).toBe(1);
    expect(err).toEqual(['install: refused inside an actor (SPEC_RUN_ACTOR=developer)']);
    expect(readdirSync(box.home)).toEqual([]);
  });

  it('machine setup: the TypeScript install names the launcher for --uninstall-nvm', async () => {
    const box = emptyMachine();
    const err: string[] = [];
    const deps = { env: box.env, cwd: box.home, print: () => {}, warn: (line: string) => err.push(line) };
    expect(await installCommand.run(['--uninstall-nvm'], deps as unknown as CliDeps)).toBe(2);
    expect(err.join('\n')).toContain('spec-run install --uninstall-nvm');
  });
});
