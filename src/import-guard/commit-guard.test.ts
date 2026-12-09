import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installPath } from '#lib/install-root';
import { sectionOf } from '#lib/markdown-sections';

const GIT = '/usr/bin/git';
const HOOK = installPath('commit-guard', 'pre-commit');
const FROZEN_LIST = installPath('commit-guard', 'frozen-files');
const PACKAGE_FILE = { scripts: { test: 'vitest run' }, dependencies: { yaml: '2.9.1' } };

const gitEnvironment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

function scratchRepository(): string {
  const place = mkdtempSync(join(tmpdir(), 'commit-guard-'));
  execFileSync(GIT, ['init', '-q', place], { env: gitEnvironment });
  return place;
}

function stage(place: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(place, name)), { recursive: true });
    writeFileSync(join(place, name), text);
  }
  execFileSync(GIT, ['-C', place, 'add', '--', ...Object.keys(files)], { env: gitEnvironment });
}

function commitBase(place: string, files: Record<string, string>): void {
  stage(place, files);
  const settings = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=guard', '-c', 'user.email=guard@example.org'];
  execFileSync(GIT, ['-C', place, ...settings, 'commit', '-q', '-m', 'base'], { env: gitEnvironment });
}

function gitIn(place: string, ...args: string[]): void {
  execFileSync(GIT, ['-C', place, ...args], { env: gitEnvironment });
}

function runHook(place: string) {
  return spawnSync(HOOK, [], { cwd: place, env: gitEnvironment, encoding: 'utf8' });
}

function packageText(scripts: Record<string, string>, dependencies: Record<string, string>): string {
  return `${JSON.stringify({ ...PACKAGE_FILE, scripts, dependencies }, null, 2)}\n`;
}

describe('commit guard refuses a frozen file', () => {
  it('refuses a commit that stages a frozen file alone', () => {
    const place = scratchRepository();
    stage(place, { 'biome.json': '{}\n' });

    const result = runHook(place);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('commit-guard: biome.json is a frozen file.');
  });

  it('passes a frozen file staged with AGENTS.md', () => {
    const place = scratchRepository();
    stage(place, { 'biome.json': '{}\n', 'AGENTS.md': '# AGENTS.md\n' });

    const result = runHook(place);

    expect(result.status).toBe(0);
  });

  it('passes a frozen file staged with a decision record', () => {
    const place = scratchRepository();
    stage(place, { 'src/import-guard/boundary-map.ts': 'export {};\n', 'docs/ADR/ADR_0099.md': '# ADR_0099\n' });

    const result = runHook(place);

    expect(result.status).toBe(0);
  });

  it('passes an ordinary file', () => {
    const place = scratchRepository();
    stage(place, { 'src/cli.ts': 'export {};\n' });

    const result = runHook(place);

    expect(result.status).toBe(0);
  });

  it('refuses a change to the scripts block of package.json', () => {
    const place = scratchRepository();
    commitBase(place, { 'package.json': packageText(PACKAGE_FILE.scripts, PACKAGE_FILE.dependencies) });
    stage(place, { 'package.json': packageText({ test: 'vitest run --bail 1' }, PACKAGE_FILE.dependencies) });

    const result = runHook(place);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('commit-guard: package.json is a frozen file.');
  });

  it('passes a change to package.json outside its scripts block', () => {
    const place = scratchRepository();
    commitBase(place, { 'package.json': packageText(PACKAGE_FILE.scripts, PACKAGE_FILE.dependencies) });
    stage(place, { 'package.json': packageText(PACKAGE_FILE.scripts, { yaml: '2.9.2' }) });

    const result = runHook(place);

    expect(result.status).toBe(0);
  });

  it.each(['src/import-guard/zażółć.ts', 'src/import-guard/say "yes".ts', 'src/import-guard/two words.ts'])('refuses the frozen file %s, whose name git would quote or split', (name) => {
    const place = scratchRepository();
    stage(place, { [name]: 'export {};\n' });

    const result = runHook(place);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`commit-guard: ${name} is a frozen file.`);
  });

  it('refuses a rename into a frozen path', () => {
    const place = scratchRepository();
    commitBase(place, { 'notes.json': '{}\n' });
    gitIn(place, 'mv', 'notes.json', 'biome.json');

    const result = runHook(place);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('commit-guard: biome.json is a frozen file.');
  });

  it('refuses the deletion of a frozen file', () => {
    const place = scratchRepository();
    commitBase(place, { 'biome.json': '{}\n' });
    gitIn(place, 'rm', '-q', 'biome.json');

    const result = runHook(place);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('commit-guard: biome.json is a frozen file.');
  });
});

const BLOCK_ENTRY = /the `([^`]+)` block of\s+`([^`]+)`/g;
const QUOTED_PATH = /`([^`]+)`/g;

function frozenEntries(agentsText: string): string[] {
  const section = sectionOf(agentsText, 'Frozen files');
  const listText = section.filter((line) => line.startsWith('- ') || line.startsWith('  ')).join(' ');
  const blocks = [...listText.matchAll(BLOCK_ENTRY)].map(([, block, file]) => `${file} ${block}`);
  const paths = [...listText.replace(BLOCK_ENTRY, '').matchAll(QUOTED_PATH)].map(([, path]) => path ?? '');
  return [...blocks, ...paths];
}

describe('frozen list matches AGENTS.md', () => {
  it('names the same entries as AGENTS.md, Frozen files, with a block of a file as one entry', () => {
    const listed = readFileSync(FROZEN_LIST, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const named = frozenEntries(readFileSync(installPath('AGENTS.md'), 'utf8'));

    expect(named.sort()).toEqual(listed.sort());
  });
});
