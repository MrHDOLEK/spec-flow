import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sdkExpectedCliVersion } from '#adapters/coding-agent';
import { hostMastra, planWorkflow } from '#bridges/workflow-host';
import { FIXED_SECRET_NAMES } from '#adapters/secret-store';
import { physicalPlan } from '#engine/api';
import { SPEC_RUN_STEPS } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { observabilityFileBeside } from '#engine/values';
import { EMPTY_BOARD, runStatePlaces } from '#processes/spec-flow/values';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';

const CLI = join(import.meta.dirname, 'cli.ts');
const folders: string[] = [];

const FILLED_HOOK = ['# Specs', '', '## Project hook', '', '- **ID prefix:** ZZ'].join('\n');

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchHome(): { home: string; repo: string; env: NodeJS.ProcessEnv } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-cli-process-')));
  folders.push(root);
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  for (const folder of [join(home, '.config', 'spec-run'), join(repo, 'docs', 'specs'), join(root, 'notes', 'Boards'), bin]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(root, 'notes', 'Boards', 'Pipeline.md'), EMPTY_BOARD);
  writeFileSync(join(repo, 'docs', 'specs', 'README.md'), `${FILLED_HOOK}\n`);
  writeFileSync(join(repo, 'docs', 'specs', 'ZZ-9-print-the-date.md'), '---\nid: ZZ-9\nmode: session\n---\n');
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n${standInMachineText(home)}`);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho '${sdkExpectedCliVersion()} (Claude Code)'\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return { home, repo, env: { HOME: home, PATH: '/usr/bin:/bin', SPEC_RUN_CLAUDE_PATH: join(bin, 'claude') } };
}

describe('cli process', () => {
  it('store: spec-run stores the spans of its last run before the process exits', async () => {
    const place = scratchHome();
    const ran = spawnSync(process.execPath, [CLI, 'start', 'ZZ-9'], { cwd: place.repo, env: place.env, encoding: 'utf8', timeout: 60_000 });
    expect(ran.status).not.toBe(0);
    const url = runStatePlaces(join(place.home, '.local', 'state')).storeUrl;
    const reader = hostMastra(url, { specRun: planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS) }, { secretNames: FIXED_SECRET_NAMES, observabilityFile: observabilityFileBeside(url) });
    try {
      const store = await reader.getStorage()?.getStore('observability');
      if (!store) throw new Error('no observability store');
      expect((await store.listTraces({})).spans.map((span) => span.name)).toContain("workflow run: 'specRun'");
    } finally {
      await reader.shutdown();
    }
  }, 60_000);
});

describe('machine places: a missing place refuses before any turn', () => {
  const MISSING = 'spec-run: the configuration lacks machine.claudeHome, machine.claudeProgram, machine.obsidianSettings, machine.managedSettings, machine.secretFolders, machine.programFolders: run spec-run install';

  it.each([['start', 'ZZ-9'], ['resume', 'ZZ-9'], ['access', 'developer'], ['serve']])('%s refuses in one line that names spec-run install, and opens no run store', (...args) => {
    const place = scratchHome();
    const notes = join(place.home, '..', 'notes');
    writeFileSync(join(place.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${notes}\n`);
    const { SPEC_RUN_CLAUDE_PATH: _left, ...env } = place.env;

    const ran = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, encoding: 'utf8', timeout: 60_000 });

    expect({ status: ran.status, lines: ran.stderr.split('\n').filter(Boolean) }).toEqual({ status: 1, lines: [MISSING] });
    expect(existsSync(join(place.home, '.local', 'state', 'spec-run', 'spec-run.db'))).toBe(false);
  }, 60_000);
});

describe('machine places: a missing place stops no command that repairs or reads the configuration', () => {
  const userFile = (home: string): string => join(home, '.config', 'spec-run', 'config.yaml');

  function lackingHome(): { home: string; repo: string; env: NodeJS.ProcessEnv } {
    const place = scratchHome();
    const notes = join(place.home, '..', 'notes');
    const lacking = standInMachineText(place.home).split('\n').filter((line) => !line.includes('claudeHome')).join('\n');
    writeFileSync(userFile(place.home), `notes:\n  backend: folder\n  folder: ${notes}\n${lacking}`);
    return place;
  }

  it.each([
    [['config', 'set', 'limits.critics', '3'], (home: string) => ({ status: 0, stderr: [], stdout: [`config set: ${userFile(home)}`] })],
    [['status'], () => ({ status: 0, stderr: [], stdout: [expect.stringContaining('no runs')] })],
    [['abandon', 'ZZ-9'], () => ({ status: 1, stderr: ['ZZ-9: no open run'], stdout: [] })],
  ])('%j reaches its own answer through the real wiring while the user file lacks machine.claudeHome', (args, answer) => {
    const place = lackingHome();

    const ran = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env: place.env, encoding: 'utf8', timeout: 60_000 });

    expect({ status: ran.status, stderr: ran.stderr.split('\n').filter(Boolean), stdout: ran.stdout.split('\n').filter(Boolean) }).toEqual(answer(place.home));
  }, 60_000);

  it('config check names the missing place and exits 1', () => {
    const place = lackingHome();

    const ran = spawnSync(process.execPath, [CLI, 'config', 'check'], { cwd: place.repo, env: place.env, encoding: 'utf8', timeout: 60_000 });

    expect({ status: ran.status, stderr: ran.stderr.split('\n').filter(Boolean) }).toEqual({
      status: 1,
      stderr: ['config check: the configuration lacks machine.claudeHome: run spec-run install'],
    });
  }, 60_000);
});

describe('machine places: a run never takes a notes folder that does not exist', () => {
  it('start refuses in one line that names SPEC_VAULT_DIR when it names a missing folder over a full user file', () => {
    const place = scratchHome();
    const missing = join(place.home, 'iCloud', 'Manager');
    writeFileSync(join(place.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: obsidian\n  folder: ${join(place.home, '..', 'notes')}\n${standInMachineText(place.home)}`);

    const ran = spawnSync(process.execPath, [CLI, 'start', 'ZZ-9'], { cwd: place.repo, env: { ...place.env, SPEC_VAULT_DIR: missing }, encoding: 'utf8', timeout: 60_000 });

    expect({ status: ran.status, lines: ran.stderr.split('\n').filter(Boolean) }).toEqual({
      status: 1,
      lines: [`spec-run: SPEC_VAULT_DIR names the notes folder ${missing}, which does not exist: unset SPEC_VAULT_DIR or point it at the vault`],
    });
    expect(existsSync(join(place.home, '.local', 'state', 'spec-run', 'spec-run.db'))).toBe(false);
  }, 60_000);
});
