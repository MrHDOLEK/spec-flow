import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { REFERENCES_FOLDER } from '#adapters/prompt-files';
import { loadConfiguration, machinePlacesOf, missingMachinePlaces } from '#adapters/settings-files';
import { CODEX_SKILL_FOLDER, CODEX_COPY_MARKER } from './codex-skill.ts';
import { sdkExpectedCliVersion } from '#adapters/coding-agent';
import { type MachineContext, processMachineContext } from './machine-context.ts';
import { installMachine } from './machine-setup.ts';
import { windowsLocalAppData } from './windows-folders.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { INSTALL_ROOT } from '#lib/install-root';

const REPOSITORY = INSTALL_ROOT;
const NVMRC = readFileSync(join(REPOSITORY, '.nvmrc'), 'utf8').trim();
const HERDR_SOURCE = join(REPOSITORY, 'config', 'herdr-template.md');

type Stub = 'apm' | 'claude' | 'op' | 'rex' | 'hc' | 'curl' | 'playwright-core';

const VAULT_FILES = join(REPOSITORY, 'config', 'obsidian-vault');
const VAULT_PLUGINS = JSON.parse(readFileSync(join(VAULT_FILES, 'plugins.json'), 'utf8')) as { id: string; release: string; version: string }[];

type Machine = { context: MachineContext; home: string; log: string; lines: string[] };

function executable(path: string, text: string): void {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

function stubScripts(folder: string, log: string): Record<Stub, string> {
  return {
    apm: [
      '#!/bin/sh',
      `printf 'apm cwd=%s %s\\n' "$PWD" "$*" >> ${log}`,
      'while [ "$#" -gt 0 ]; do if [ "$1" = --root ]; then mkdir -p "$2" && : > "$2/apm.lock.yaml"; fi; shift; done',
    ].join('\n'),
    claude: [
      '#!/bin/sh',
      `printf 'claude CLAUDE_CONFIG_DIR=%s %s\\n' "\${CLAUDE_CONFIG_DIR-unset}" "$*" >> ${log}`,
      `if [ "$1 $2" = "mcp get" ]; then test -e ${folder}/registered; exit $?; fi`,
      `if [ "$1 $2" = "mcp add" ]; then : > ${folder}/registered; fi`,
      'exit 0',
    ].join('\n'),
    op: `#!/bin/sh\nprintf 'op %s\\n' "$*" >> ${log}\n`,
    rex: '#!/bin/sh\n',
    hc: '#!/bin/sh\n',
    'playwright-core': [
      '#!/bin/sh',
      `printf 'playwright-core %s\\n' "$*" >> ${log}`,
      `if [ "$2" = --dry-run ]; then printf '  Install location:    %s\\n' ${folder}/browsers/chromium ${folder}/browsers/headless-shell; exit 0; fi`,
      `mkdir -p ${folder}/browsers/chromium ${folder}/browsers/headless-shell`,
    ].join('\n'),
    curl: [
      '#!/bin/sh',
      `printf 'curl %s\\n' "$*" >> ${log}`,
      'case "$2" in',
      `  */manifest.json) printf '{"version":"%s"}' "$(printf '%s' "$2" | sed 's#.*/download/\\([^/]*\\)/manifest.json#\\1#')" > "$4" ;;`,
      '  *) : > "$4" ;;',
      'esac',
    ].join('\n'),
  };
}

function notesFolderIn(home: string, folder: string): void {
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  const obsidianSettings = join(home, '.config', 'obsidian');
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `secrets:\n  source: file\nnotes:\n  folder: ${JSON.stringify(folder)}\nmachine:\n  obsidianSettings: ${JSON.stringify(obsidianSettings)}\n`);
}

function machine(stubs: Stub[], extra: Partial<MachineContext> = {}): Machine {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-machine-'));
  const home = join(root, 'home');
  const bin = join(root, 'stubs');
  const log = join(root, 'calls.log');
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(log, '');
  const scripts = stubScripts(bin, log);
  for (const name of stubs) executable(join(bin, name), scripts[name]);
  const lines: string[] = [];
  const context: MachineContext = {
    home,
    repository: REPOSITORY,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, SPEC_RUN_MANAGED_SETTINGS: join(root, 'no-admin', 'managed-settings.json'), SPEC_RUN_CLAUDE_HOME: join(home, '.claude') },
    nodeVersion: `v${NVMRC}`,
    browserInstaller: join(bin, 'playwright-core'),
    system: 'linux',
    windowsCalls: { fixedShell: join(root, 'windows', 'System32', 'cmd.exe'), limitMs: PROCESS_TEST_MS },
    print: (line) => lines.push(line),
    ...extra,
  };
  return { context, home, log, lines };
}

function calls(log: string): string[] {
  return readFileSync(log, 'utf8').split('\n').filter(Boolean);
}

function tree(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((path) => {
      const full = join(folder, path);
      const stat = lstatSync(full);
      return `${relative(folder, full)} ${stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'dir' : stat.size} ${stat.mtimeMs}`;
    })
    .sort();
}

function lineOf(lines: string[], part: string): string {
  return lines.find((line) => line.startsWith(`${part}: `)) ?? `${part}: no line`;
}

type Manifest = { version: string; dependencies?: Record<string, string> };

type ApmSource = { path?: string; git?: string; ref?: string; skills?: string[] };

const PINNED_COMMIT = /^[0-9a-f]{40}$/;

function foundPath(path: string | undefined): string {
  if (path === undefined) throw new Error('the package does not resolve; run npm ci');
  return path;
}

function manifestAt(path: string | undefined): Manifest {
  return JSON.parse(readFileSync(foundPath(path), 'utf8')) as Manifest;
}

describe('machine setup', { timeout: PROCESS_TEST_MS }, () => {
  it("machine setup: apm installs the tool's manifest into the run's own folder", () => {
    const box = machine(['apm']);
    installMachine(box.context, { check: false });
    const folder = join(box.home, '.local', 'share', 'spec-run', 'apm');
    expect(calls(box.log)).toContain(`apm cwd=${REPOSITORY} install --only apm --root ${folder} --target claude`);
    expect(existsSync(join(folder, 'apm.lock.yaml'))).toBe(true);
    expect(lineOf(box.lines, 'apm')).toBe(`apm: installed in ${folder}`);
  });

  it('machine setup: apm under --check reports the missing install and runs nothing', () => {
    const box = machine(['apm']);
    expect(installMachine(box.context, { check: true })).toBe(false);
    expect(calls(box.log)).toEqual([]);
    expect(lineOf(box.lines, 'apm')).toBe(`apm: missing: ${join(box.home, '.local', 'share', 'spec-run', 'apm')}`);
  });

  it('machine setup: apm not on PATH is named, and the install goes on', () => {
    const box = machine(['claude']);
    expect(installMachine(box.context, { check: false })).toBe(false);
    expect(lineOf(box.lines, 'apm')).toBe('apm: not on PATH; install APM, then run spec-run install again');
    expect(lineOf(box.lines, 'launcher')).toMatch(/^launcher: /);
  });

  it('machine setup: browser installs Chromium with playwright-core of the repository and names where it lies', () => {
    const box = machine(['playwright-core']);
    const stubs = join(box.home, '..', 'stubs');

    installMachine(box.context, { check: false });

    expect({ calls: calls(box.log), line: lineOf(box.lines, 'browser') }).toEqual({
      calls: ['playwright-core install --dry-run chromium', 'playwright-core install chromium', 'playwright-core install --dry-run chromium'],
      line: `browser: installed in ${join(stubs, 'browsers', 'chromium')}`,
    });
  });

  it('machine setup: browser under --check names the missing Chromium and installs nothing', () => {
    const box = machine(['playwright-core']);

    installMachine(box.context, { check: true });

    expect({ calls: calls(box.log), line: lineOf(box.lines, 'browser') }).toEqual({
      calls: ['playwright-core install --dry-run chromium'],
      line: `browser: missing: ${join(box.home, '..', 'stubs', 'browsers', 'chromium')}`,
    });
  });

  it('machine setup: browser with no playwright-core in the repository asks for npm ci', () => {
    const box = machine([]);

    installMachine(box.context, { check: false });

    expect(lineOf(box.lines, 'browser')).toBe(`browser: no playwright-core at ${box.context.browserInstaller}; run npm ci, then spec-run install again`);
  });

  it('machine setup: browser installs with the playwright-core version that @mastra/agent-browser resolves', () => {
    const repositoryManifest = join(REPOSITORY, 'package.json');
    const agentBrowserManifest = foundPath(findPackageJSON('@mastra/agent-browser', repositoryManifest));
    const declared = manifestAt(repositoryManifest).dependencies?.['playwright-core'];

    const resolved = {
      repository: manifestAt(findPackageJSON('playwright-core', repositoryManifest)).version,
      agentBrowser: manifestAt(findPackageJSON('playwright-core', agentBrowserManifest)).version,
    };

    expect(resolved).toEqual({ repository: declared, agentBrowser: declared });
  });

  it("machine setup: the manifest lists the repository's skills by path and the skill sources at a pinned commit, as skills only", () => {
    const manifest = parse(readFileSync(join(REPOSITORY, 'apm.yml'), 'utf8')) as { dependencies: { apm: ApmSource[] } };
    const sources = manifest.dependencies.apm;

    const local = sources.flatMap((source) => (source.git === undefined ? [source.path ?? ''] : []));
    const remote = sources.flatMap((source) => (source.git === undefined ? [] : [{ git: source.git, pinned: PINNED_COMMIT.test(source.ref ?? ''), skills: source.skills }]));
    expect({ local, missing: local.filter((path) => !existsSync(join(REPOSITORY, path))) }).toEqual({ local: ['./actor-skills/writing-commits-and-prs'], missing: [] });
    expect(remote).toEqual([
      { git: 'https://github.com/GaZmagik/iso-24495.git', pinned: true, skills: ['*'] },
      { git: 'https://github.com/jgraph/drawio-mcp.git', pinned: true, skills: ['*'] },
    ]);
  });

  it('machine setup: the install changes no file under ~/.claude, and carries spec-flow in its own skills folder', () => {
    const box = machine(['apm', 'claude', 'op', 'rex', 'hc', 'curl', 'playwright-core']);
    mkdirSync(join(box.home, '.claude', 'skills', 'spec-flow'), { recursive: true });
    writeFileSync(join(box.home, '.claude', 'settings.json'), '{}\n');
    writeFileSync(join(box.home, '.claude', 'skills', 'spec-flow', 'SKILL.md'), 'personal\n');
    const before = tree(join(box.home, '.claude'));

    installMachine(box.context, { check: false });

    const carried = join(box.home, '.local', 'share', 'spec-run', 'apm', '.claude', 'skills', 'spec-flow');
    expect(tree(join(box.home, '.claude'))).toEqual(before);
    expect(readFileSync(join(carried, 'SKILL.md'), 'utf8')).toBe(readFileSync(join(REPOSITORY, 'skill', 'SKILL.md'), 'utf8'));
    expect(readFileSync(join(carried, 'references', 'shell.md'), 'utf8')).toBe(readFileSync(join(REPOSITORY, REFERENCES_FOLDER, 'shell.md'), 'utf8'));
  });

  it('machine setup: --check reports each part on a scratch HOME and changes nothing', () => {
    const box = machine(['apm', 'claude', 'op', 'rex', 'hc'], {});
    const before = tree(box.home);
    expect(installMachine(box.context, { check: true })).toBe(false);
    expect(tree(box.home)).toEqual(before);
    expect(calls(box.log).filter((line) => !line.includes(' mcp get '))).toEqual([]);
    const parts = box.lines.map((line) => line.split(':')[0]);
    expect(parts).toEqual(['node', 'configuration', 'machine places', 'claude', 'secrets', 'notes', 'apm', 'spec-flow skill', 'browser', 'launcher', 'mcp', 'herdr template', 'codex skill', 'managed settings', 'terminal hosts']);
    expect(lineOf(box.lines, 'configuration')).toBe(`configuration: missing: ${join(box.home, '.config', 'spec-run', 'config.yaml')}`);
  });

  it('machine setup: node is named with the version .nvmrc asks for', () => {
    const box = machine([], { nodeVersion: 'v20.1.0' });
    installMachine(box.context, { check: true });
    expect(lineOf(box.lines, 'node')).toBe(`node: v20.1.0, wanted v${NVMRC}`);
  });

  it('machine setup: the install writes config.yaml where it is missing: 1password with op on PATH, else file', () => {
    for (const [stubs, source] of [
      [['op'], '1password'],
      [[], 'file'],
    ] as const) {
      const box = machine([...stubs]);
      installMachine(box.context, { check: false });
      const file = join(box.home, '.config', 'spec-run', 'config.yaml');
      const text = readFileSync(file, 'utf8');
      expect(text).toContain(`source: ${source}`);
      expect(statSync(file).mode & 0o077).toBe(0);
      expect(loadConfiguration({ home: box.home, cwd: '/', env: {} }, { withoutRepository: true }).configuration.secrets.source).toBe(source);
    }
  });

  it('machine setup: the install keeps an existing config.yaml', () => {
    const box = machine(['op']);
    const file = join(box.home, '.config', 'spec-run', 'config.yaml');
    mkdirSync(join(box.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(file, '# mine\nsecrets:\n  source: file\n');
    installMachine(box.context, { check: false });
    expect(readFileSync(file, 'utf8').startsWith('# mine\nsecrets:\n  source: file\n')).toBe(true);
    expect(lineOf(box.lines, 'configuration')).toBe(`configuration: ${file}`);
  });

  it('machine setup: secrets under file refuse a configure.env that others may read, and never read it', () => {
    const box = machine([]);
    const folder = join(box.home, '.config', 'spec-run');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'config.yaml'), 'secrets:\n  source: file\n');
    writeFileSync(join(folder, 'configure.env'), 'SPEC_VAULT_KEY=dummy-value\n', { mode: 0o644 });
    chmodSync(join(folder, 'configure.env'), 0o644);
    installMachine(box.context, { check: true });
    expect(lineOf(box.lines, 'secrets')).toBe(`secrets: file, ${join(folder, 'configure.env')} may be read by others: run chmod 600 on it`);
    chmodSync(join(folder, 'configure.env'), 0o600);
    box.lines.length = 0;
    installMachine(box.context, { check: true });
    expect(lineOf(box.lines, 'secrets')).toBe(`secrets: file, ${join(folder, 'configure.env')}`);
    expect(box.lines.join('\n')).not.toContain('dummy-value');
  });

  it('machine setup: the launcher is linked where it is missing, and an existing one is kept', () => {
    const box = machine([]);
    installMachine(box.context, { check: false });
    const launcher = join(box.home, '.local', 'bin', 'spec-run');
    expect(readlinkSync(launcher)).toBe(join(REPOSITORY, 'bin', 'spec-run'));
    const kept = machine([]);
    mkdirSync(join(kept.home, '.local', 'bin'), { recursive: true });
    writeFileSync(join(kept.home, '.local', 'bin', 'spec-run'), '#!/bin/sh\n');
    installMachine(kept.context, { check: false });
    expect(readFileSync(join(kept.home, '.local', 'bin', 'spec-run'), 'utf8')).toBe('#!/bin/sh\n');
  });

  it('machine setup: a launcher that runs another copy is kept and named, and a wrapper of this copy passes', () => {
    const other = machine([]);
    const path = join(other.home, '.local', 'bin', 'spec-run');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '#!/bin/sh\nexec "/somewhere/else/bin/spec-run" "$@"\n');
    expect(installMachine(other.context, { check: false })).toBe(false);
    expect(lineOf(other.lines, 'launcher')).toBe(
      `launcher: ${path} runs another copy of spec-run, not ${join(REPOSITORY, 'bin', 'spec-run')}; remove it, then run spec-run install again`,
    );
    expect(readFileSync(path, 'utf8')).toContain('/somewhere/else/');
    const wrapper = machine([]);
    const wrapped = join(wrapper.home, '.local', 'bin', 'spec-run');
    mkdirSync(dirname(wrapped), { recursive: true });
    writeFileSync(wrapped, `#!/bin/sh\nexec "${join(REPOSITORY, 'bin', 'spec-run')}" "$@"\n`);
    installMachine(wrapper.context, { check: true });
    expect(lineOf(wrapper.lines, 'launcher')).toBe(`launcher: ${wrapped}`);
  });

  it('machine setup: spec-run mcp is registered through claude, in the home SPEC_RUN_CLAUDE_HOME names', () => {
    const box = machine(['claude']);
    const accountHome = join(box.home, '.claude-account-work');
    box.context.env.SPEC_RUN_CLAUDE_HOME = accountHome;
    installMachine(box.context, { check: false });
    expect(calls(box.log)).toContain(`claude CLAUDE_CONFIG_DIR=${accountHome} mcp add --scope user spec-run -- ${join(box.home, '.local', 'bin', 'spec-run')} mcp`);
    box.lines.length = 0;
    installMachine(box.context, { check: false });
    expect(calls(box.log).filter((line) => line.includes('mcp add'))).toHaveLength(1);
    expect(lineOf(box.lines, 'mcp')).toBe(`mcp: spec-run registered in ${accountHome}`);
  });

  it("machine setup: Herdr's template is written where it is missing, equal to its source", () => {
    const box = machine([]);
    installMachine(box.context, { check: false });
    const template = join(box.home, '.config', 'herdr-core', 'templates', 'spec-run.md');
    expect(readFileSync(template, 'utf8')).toBe(readFileSync(HERDR_SOURCE, 'utf8'));
    writeFileSync(template, 'mine\n');
    installMachine(box.context, { check: false });
    expect(readFileSync(template, 'utf8')).toBe('mine\n');
  });

  it("machine setup: Codex's skill copy holds the references as files, and a copy another installer made is kept", () => {
    const box = machine([]);
    installMachine(box.context, { check: false });
    const copy = join(box.home, CODEX_SKILL_FOLDER);
    expect(lstatSync(join(copy, 'references')).isDirectory()).toBe(true);
    expect(readFileSync(join(copy, 'references', 'shell.md'), 'utf8')).toBe(readFileSync(join(REPOSITORY, REFERENCES_FOLDER, 'shell.md'), 'utf8'));
    expect(existsSync(join(copy, CODEX_COPY_MARKER))).toBe(true);
    const kept = machine([]);
    const other = join(kept.home, CODEX_SKILL_FOLDER);
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'SKILL.md'), 'from APM\n');
    installMachine(kept.context, { check: false });
    expect(readFileSync(join(other, 'SKILL.md'), 'utf8')).toBe('from APM\n');
    expect(lineOf(kept.lines, 'codex skill')).toBe(`codex skill: kept ${other}, made by another installer`);
  });

  it('machine setup: --check names an admin managed-settings tier', () => {
    const box = machine([]);
    const admin = join(box.home, 'admin', 'managed-settings.json');
    mkdirSync(join(box.home, 'admin'));
    writeFileSync(admin, '{}\n');
    box.context.env.SPEC_RUN_MANAGED_SETTINGS = admin;
    installMachine(box.context, { check: true });
    expect(lineOf(box.lines, 'managed settings')).toBe(
      `managed settings: admin tier at ${admin}; Claude Code drops the run's managed rules, and the denies hold through disallowedTools and the callback`,
    );
  });

  it('machine setup: the install changes no file under ~/.claude', () => {
    const box = machine(['apm', 'claude', 'op']);
    mkdirSync(join(box.home, '.claude', 'skills'), { recursive: true });
    writeFileSync(join(box.home, '.claude', 'settings.json'), '{}\n');
    symlinkSync(join(REPOSITORY, 'skill'), join(box.home, '.claude', 'skills', 'spec-flow'));
    const before = tree(join(box.home, '.claude'));
    installMachine(box.context, { check: false });
    expect(tree(join(box.home, '.claude'))).toEqual(before);
  });

  it('machine setup: a broken config.yaml fails its line, and --check still prints every part', () => {
    const box = machine([]);
    const file = join(box.home, '.config', 'spec-run', 'config.yaml');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'secrets:\n  source: carrier-pigeon\n');
    expect(installMachine(box.context, { check: true })).toBe(false);
    expect(box.lines).toHaveLength(15);
    expect(lineOf(box.lines, 'configuration')).toMatch(/^configuration: failed: .*source/);
    expect(lineOf(box.lines, 'terminal hosts')).toMatch(/^terminal hosts: /);
  });

  it("machine setup: claude reports the version check the run makes at its start", () => {
    const expected = sdkExpectedCliVersion();
    for (const [printed, line] of [
      [expected, (path: string) => `claude: ${path} ${expected}, the version the agent SDK expects`],
      ['0.0.1', (path: string) => `claude: ${path}: refused: claude 0.0.1 differs in major or minor from ${expected}, the version the agent SDK expects. Update the SDK in package.json.`],
    ] as const) {
      const box = machine([]);
      const claude = join(box.home, 'claude-stub');
      executable(claude, `#!/bin/sh\necho '${printed} (Claude Code)'\n`);
      box.context.env.SPEC_RUN_CLAUDE_PATH = claude;
      installMachine(box.context, { check: true });
      expect(lineOf(box.lines, 'claude')).toBe(line(claude));
    }
  });

  it('machine setup: the install parts read a machine place under ~ as the run does', () => {
    const box = machine(['claude']);
    const claude = join(box.home, '.local', 'bin', 'claude');
    mkdirSync(dirname(claude), { recursive: true });
    executable(claude, `#!/bin/sh\necho '${sdkExpectedCliVersion()} (Claude Code)'\n`);
    mkdirSync(join(box.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(box.home, '.config', 'spec-run', 'config.yaml'), 'secrets:\n  source: file\nmachine:\n  claudeHome: ~/.claude-work\n  claudeProgram: ~/.local/bin/claude\n');
    delete box.context.env.SPEC_RUN_CLAUDE_HOME;

    installMachine(box.context, { check: false });

    expect({ claude: lineOf(box.lines, 'claude'), mcp: lineOf(box.lines, 'mcp') }).toEqual({
      claude: `claude: ${claude} ${sdkExpectedCliVersion()}, the version the agent SDK expects`,
      mcp: `mcp: spec-run registered in ${join(box.home, '.claude-work')}`,
    });
  });

  it('machine setup: the managed settings come from machine.managedSettings, and SPEC_RUN_MANAGED_SETTINGS adds paths', () => {
    const box = machine([]);
    const [listed, added] = [join(box.home, 'listed', 'managed-settings.json'), join(box.home, 'added', 'managed-settings.json')];
    for (const path of [listed, added]) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '{}\n');
    }
    mkdirSync(join(box.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(box.home, '.config', 'spec-run', 'config.yaml'), `secrets:\n  source: file\nmachine:\n  managedSettings: [${JSON.stringify(listed)}]\n`);
    box.context.env.SPEC_RUN_MANAGED_SETTINGS = added;

    installMachine(box.context, { check: true });

    expect(lineOf(box.lines, 'managed settings')).toBe(
      `managed settings: admin tier at ${listed}, ${added}; Claude Code drops the run's managed rules, and the denies hold through disallowedTools and the callback`,
    );
  });

  it('machine setup: the starter user file names the schema relative to the user file', () => {
    const box = machine(['op']);
    installMachine(box.context, { check: false });
    const file = join(box.home, '.config', 'spec-run', 'config.yaml');
    const schemaLine = /^# yaml-language-server: \$schema=(\.\.\/\S+)$/m;
    const starter = schemaLine.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
    expect(resolve(dirname(file), starter)).toBe(join(REPOSITORY, 'config', 'schema.json'));
  });

  it('machine setup: notes under the folder backend name the folder and set up no vault', () => {
    const box = machine(['curl']);
    mkdirSync(join(box.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(box.home, '.config', 'spec-run', 'config.yaml'), 'notes:\n  backend: folder\n  folder: /notes/spec-flow\n');
    installMachine(box.context, { check: false });
    expect(lineOf(box.lines, 'notes')).toBe('notes: folder /notes/spec-flow');
    expect(existsSync(join(box.home, 'Library'))).toBe(false);
    expect(calls(box.log).filter((line) => line.startsWith('curl'))).toEqual([]);
  });

  it('machine setup: the vault waits until Obsidian has run, and the install writes nothing before', () => {
    const box = machine(['curl']);
    notesFolderIn(box.home, join(box.home, 'vaults', 'Manager'));
    installMachine(box.context, { check: false });
    expect(lineOf(box.lines, 'notes')).toBe('notes: obsidian, Obsidian has not run yet: open it once, then run spec-run install again');
    expect(existsSync(join(box.home, '.config', 'obsidian'))).toBe(false);
    expect(calls(box.log).filter((line) => line.startsWith('curl'))).toEqual([]);
  });

  it('machine setup: the vault gets its registration, the plugins at their versions, the blocked commands and the base files, and a second install downloads nothing', () => {
    const box = machine(['curl']);
    const registry = join(box.home, '.config', 'obsidian', 'obsidian.json');
    mkdirSync(dirname(registry), { recursive: true });
    writeFileSync(registry, JSON.stringify({ vaults: {} }));
    const vault = join(box.home, 'vaults', 'Manager');
    notesFolderIn(box.home, vault);
    const settings = join(vault, '.obsidian', 'plugins', 'cli-rest-mcp', 'data.json');
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, JSON.stringify({ port: 27124, blockedCommands: ['delete'] }));
    writeFileSync(join(vault, '.obsidian', 'graph.json'), 'mine\n');

    installMachine(box.context, { check: false });

    const versions = VAULT_PLUGINS.map((plugin) => `${plugin.id} ${plugin.version}`).join(', ');
    expect(lineOf(box.lines, 'notes')).toBe(`notes: obsidian, vault ${vault}, ${versions} on`);
    const { vaults } = JSON.parse(readFileSync(registry, 'utf8')) as { vaults: Record<string, { path: string }> };
    expect(Object.values(vaults).map((entry) => entry.path)).toEqual([vault]);
    expect(JSON.parse(readFileSync(join(vault, '.obsidian', 'community-plugins.json'), 'utf8'))).toEqual(VAULT_PLUGINS.map((plugin) => plugin.id));
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ port: 27124, blockedCommands: ['delete', 'rename', 'move'] });
    expect(readFileSync(join(vault, '.obsidian', 'graph.json'), 'utf8')).toBe('mine\n');
    expect(readFileSync(join(vault, 'Boards', 'Repos.base'), 'utf8')).toBe(readFileSync(join(VAULT_FILES, 'Repos.base'), 'utf8'));
    expect(readFileSync(join(vault, 'Knowledge', 'Knowledge.base'), 'utf8')).toBe(readFileSync(join(VAULT_FILES, 'Knowledge.base'), 'utf8'));
    expect(existsSync(join(vault, 'Tickets'))).toBe(true);
    const first = VAULT_PLUGINS[0];
    const downloads = calls(box.log).filter((line) => line.startsWith('curl'));
    expect(downloads).toContain(`curl -fsSL https://github.com/${first?.release}/releases/download/${first?.version}/main.js -o ${join(vault, '.obsidian', 'plugins', first?.id ?? '', 'main.js')}`);
    expect(downloads).toHaveLength(VAULT_PLUGINS.length * 3);

    box.lines.length = 0;
    installMachine(box.context, { check: false });
    expect(calls(box.log).filter((line) => line.startsWith('curl'))).toHaveLength(VAULT_PLUGINS.length * 3);
    expect(Object.keys((JSON.parse(readFileSync(registry, 'utf8')) as { vaults: object }).vaults)).toHaveLength(1);
  });

  it('machine setup: --check names what the vault lacks, in the folder notes.folder names, and changes nothing', () => {
    const box = machine([]);
    const vault = join(box.home, 'elsewhere', 'Manager');
    notesFolderIn(box.home, vault);
    installMachine(box.context, { check: true });
    const line = lineOf(box.lines, 'notes');
    expect(line.startsWith(`notes: obsidian, vault ${vault}: not registered in Obsidian; `)).toBe(true);
    expect(line).toContain(`cli-rest-mcp missing, wanted ${VAULT_PLUGINS.find((plugin) => plugin.id === 'cli-rest-mcp')?.version}`);
    expect(line).toContain('cli-rest-mcp does not block rename, move');
    expect(existsSync(vault)).toBe(false);
  });
});

function placesBox(system: MachineContext['system'], answers: readonly string[] | undefined) {
  const box = machine(['op']);
  const asked: string[] = [];
  const queue = [...(answers ?? [])];
  box.context.system = system;
  box.context.env = { HOME: box.home, PATH: dirname(box.context.browserInstaller) };
  if (answers !== undefined) {
    box.context.ask = (question) => {
      asked.push(question);
      return queue.shift();
    };
  } else {
    delete box.context.ask;
  }
  return { ...box, asked };
}

const SLEEP_AFTER_ANSWER = 'exec /bin/sleep 3\n';
const SLOW_START_LIMIT_MS = 5_000;
const HANG_PAST_SLOW_START = 'exec /bin/sleep 60\n';

function linuxSecretFolders(home: string): string[] {
  return [join(home, '.config', '1Password'), join(home, 'snap', '1password', 'current', '.config', '1Password')];
}

function windowsShell(place: string, log: string, after = ''): void {
  mkdirSync(dirname(place), { recursive: true });
  executable(place, `#!/bin/sh\nprintf 'cmd.exe %s\\n' "$*" >> ${log}\necho 'UNC paths are not supported.' >&2\n[ "$*" = '/d /c echo %LOCALAPPDATA%' ] && printf 'C:\\\\Users\\\\owner\\\\AppData\\\\Local\\r\\n'\n${after}`);
}

function pathConverter(stubs: string, windowsFolder: string, after = ''): void {
  executable(join(stubs, 'wslpath'), `#!/bin/sh\n[ "$1 $2" = '-u C:\\Users\\owner\\AppData\\Local' ] && echo ${windowsFolder}\n${after}`);
}

function stagedWslHome(box: Machine): { vault: string; claude: string; windowsFolder: string; stubs: string } {
  const { home } = box;
  const stubs = dirname(box.context.browserInstaller);
  const vault = join(home, 'vaults', 'Manager');
  const claude = join(home, '.local', 'bin', 'claude');
  const windowsFolder = join(home, 'mnt', 'c', 'Users', 'owner', 'AppData', 'Local');
  for (const folder of [vault, join(home, '.claude'), dirname(claude), join(home, '.config', 'obsidian'), windowsFolder]) mkdirSync(folder, { recursive: true });
  executable(claude, `#!/bin/sh\necho '${sdkExpectedCliVersion()} (Claude Code)'\n`);
  writeFileSync(join(home, '.config', 'obsidian', 'obsidian.json'), JSON.stringify({ vaults: { a1: { path: vault, ts: 1 }, b2: { path: join(home, 'vaults', 'Other'), ts: 2 } } }));
  windowsShell(join(stubs, 'cmd.exe'), box.log);
  pathConverter(stubs, windowsFolder);
  return { vault, claude, windowsFolder, stubs };
}

describe('machine places: a staged WSL home with the Linux Obsidian', () => {
  it('writes every place from the table, the Obsidian registry, the found programs and the Windows app folder, so the run needs no variable', () => {
    const box = placesBox('wsl', undefined);
    const staged = stagedWslHome(box);

    installMachine(box.context, { check: false });
    const { configuration } = loadConfiguration({ home: box.home, cwd: '/', env: { HOME: box.home } }, { withoutRepository: true });

    expect(missingMachinePlaces(configuration)).toEqual([]);
    expect(machinePlacesOf(configuration, box.home)).toEqual({
      notesFolder: staged.vault,
      claudeHome: join(box.home, '.claude'),
      claudeProgram: staged.claude,
      obsidianSettings: join(box.home, '.config', 'obsidian'),
      managedSettings: ['/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-settings.d'],
      secretFolders: [...linuxSecretFolders(box.home), join(staged.windowsFolder, '1Password')],
      programFolders: ['/home/linuxbrew/.linuxbrew/bin'],
    });
    expect(lineOf(box.lines, 'machine places')).toBe('machine places: wsl, every place set');
  });

  it('finds the Windows app folder through the fixed place of cmd.exe when PATH holds no cmd.exe', () => {
    const box = placesBox('wsl', undefined);
    const staged = stagedWslHome(box);
    rmSync(join(staged.stubs, 'cmd.exe'));
    windowsShell(box.context.windowsCalls.fixedShell, box.log);

    installMachine(box.context, { check: false });

    const { configuration } = loadConfiguration({ home: box.home, cwd: '/', env: { HOME: box.home } }, { withoutRepository: true });
    expect(configuration.machine?.secretFolders).toEqual([...linuxSecretFolders(box.home), join(staged.windowsFolder, '1Password')]);
  });

  it.each([
    ['cmd.exe is neither on PATH nor at its fixed place', (staged: ReturnType<typeof stagedWslHome>) => rmSync(join(staged.stubs, 'cmd.exe'))],
    [
      'cmd.exe answers past its time limit',
      (staged: ReturnType<typeof stagedWslHome>, box: ReturnType<typeof placesBox>) => {
        windowsShell(join(staged.stubs, 'cmd.exe'), box.log, SLEEP_AFTER_ANSWER);
        box.context.windowsCalls.limitMs = 500;
      },
    ],
    ['wslpath fails', (staged: ReturnType<typeof stagedWslHome>) => executable(join(staged.stubs, 'wslpath'), '#!/bin/sh\nexit 1\n')],
    ['the folder that wslpath names does not exist', (staged: ReturnType<typeof stagedWslHome>) => rmSync(staged.windowsFolder, { recursive: true })],
  ])('writes machine.secretFolders with the resolved table paths, asks nothing and leaves no place open when %s', (_case, unfound) => {
    const box = placesBox('wsl', [join('/', 'typed', '1Password')]);
    unfound(stagedWslHome(box), box);

    installMachine(box.context, { check: false });

    const { configuration } = loadConfiguration({ home: box.home, cwd: '/', env: { HOME: box.home } }, { withoutRepository: true });
    expect({
      asked: box.asked,
      missing: missingMachinePlaces(configuration),
      secretFolders: configuration.machine?.secretFolders,
      lines: box.lines.filter((line) => line.startsWith('machine places: ')),
    }).toEqual({
      asked: [],
      missing: [],
      secretFolders: linuxSecretFolders(box.home),
      lines: ['machine places: wsl, every place set'],
    });
  });

  it.each([
    ['cmd.exe', (staged: ReturnType<typeof stagedWslHome>, log: string) => windowsShell(join(staged.stubs, 'cmd.exe'), log, SLEEP_AFTER_ANSWER)],
    ['wslpath', (staged: ReturnType<typeof stagedWslHome>) => pathConverter(staged.stubs, staged.windowsFolder, SLEEP_AFTER_ANSWER)],
  ])('counts a %s call past its time limit as not found, even when it answered before the limit', (_program, sleeping) => {
    const box = placesBox('wsl', undefined);
    sleeping(stagedWslHome(box), box.log);
    box.context.windowsCalls.limitMs = 500;

    const found = windowsLocalAppData(box.context);

    expect(found).toBeUndefined();
  });

  it('bounds each Windows call of the install at 15 seconds and knows the fixed place of cmd.exe', () => {
    const context = processMachineContext({}, () => {}, join('/', 'home', 'owner'));

    expect(context.windowsCalls).toEqual({ fixedShell: '/mnt/c/Windows/System32/cmd.exe', limitMs: 15_000 });
  });

  it('calls a hung cmd.exe once in one install', { timeout: PROCESS_TEST_MS }, () => {
    const box = placesBox('wsl', undefined);
    windowsShell(join(stagedWslHome(box).stubs, 'cmd.exe'), box.log, HANG_PAST_SLOW_START);
    box.context.windowsCalls.limitMs = SLOW_START_LIMIT_MS;

    installMachine(box.context, { check: false });

    expect(calls(box.log).filter((line) => line.startsWith('cmd.exe '))).toHaveLength(1);
  });

  it('asks in a terminal for a place with no candidate, and without a terminal leaves it open in one line', () => {
    const asking = placesBox('wsl', [join('/', 'chosen', 'claude')]);
    stagedWslHome(asking);
    rmSync(join(asking.home, '.local', 'bin', 'claude'));
    const silent = placesBox('wsl', undefined);
    stagedWslHome(silent);
    rmSync(join(silent.home, '.local', 'bin', 'claude'));

    installMachine(asking.context, { check: false });
    const complete = installMachine(silent.context, { check: false });

    const chosen = loadConfiguration({ home: asking.home, cwd: '/', env: {} }, { withoutRepository: true }).configuration.machine?.claudeProgram;
    const open = silent.lines.filter((line) => line.startsWith('machine places: '));
    expect({ asked: asking.asked.length, chosen }).toEqual({ asked: 1, chosen: '/chosen/claude' });
    expect({ complete, open }).toEqual({
      complete: false,
      open: [`machine places: machine.claudeProgram: found none of ${join(silent.home, '.local', 'bin', 'claude')}; run spec-run config set machine.claudeProgram <path>`],
    });
  });

  it('writes a typed answer under ~ as an absolute path', () => {
    const asking = placesBox('wsl', ['~/chosen/claude']);
    stagedWslHome(asking);
    rmSync(join(asking.home, '.local', 'bin', 'claude'));

    installMachine(asking.context, { check: false });

    const written = parse(readFileSync(join(asking.home, '.config', 'spec-run', 'config.yaml'), 'utf8')) as { machine: { claudeProgram: string } };
    expect(written.machine.claudeProgram).toBe(join(asking.home, 'chosen', 'claude'));
  });
});

describe('machine places: --check names each missing place and changes nothing', () => {
  it('names notes.folder and the six machine keys with their proposals, exits 1 and writes nothing', () => {
    const box = placesBox('linux', undefined);
    const before = tree(box.home);

    const complete = installMachine(box.context, { check: true });

    const line = lineOf(box.lines, 'machine places');
    expect({ complete, unchanged: tree(box.home) }).toEqual({ complete: false, unchanged: before });
    expect(line.startsWith('machine places: linux, missing notes.folder')).toBe(true);
    for (const key of ['claudeHome', 'claudeProgram', 'obsidianSettings', 'managedSettings', 'secretFolders', 'programFolders']) expect(line).toContain(`machine.${key}`);
    expect(line).toContain(`machine.secretFolders proposed ${join(box.home, '.config', '1Password')}, ${join(box.home, 'snap', '1password', 'current', '.config', '1Password')}`);
  });

  it('proposes a set variable first', () => {
    const box = placesBox('linux', undefined);
    box.context.env.SPEC_RUN_CLAUDE_HOME = join(box.home, 'claude-elsewhere');
    box.context.env.SPEC_VAULT_DIR = join(box.home, 'vault-elsewhere');
    for (const folder of ['claude-elsewhere', 'vault-elsewhere']) mkdirSync(join(box.home, folder));

    installMachine(box.context, { check: true });

    const line = lineOf(box.lines, 'machine places');
    expect(line).toContain(`notes.folder proposed ${join(box.home, 'vault-elsewhere')}`);
    expect(line).toContain(`machine.claudeHome proposed ${join(box.home, 'claude-elsewhere')}`);
  });

  it('leaves a place open in its own line that names its set variable when the variable names a missing path, asks nothing and writes nothing for it', () => {
    const box = placesBox('wsl', [join('/', 'typed', 'Manager')]);
    stagedWslHome(box);
    const missing = join(box.home, 'iCloud', 'Manager');
    box.context.env.SPEC_VAULT_DIR = missing;

    const complete = installMachine(box.context, { check: false });

    const { configuration } = loadConfiguration({ home: box.home, cwd: '/', env: { HOME: box.home } }, { withoutRepository: true });
    expect({ complete, asked: box.asked, folder: configuration.notes.folder, open: box.lines.filter((line) => line.startsWith('machine places: ')) }).toEqual({
      complete: false,
      asked: [],
      folder: undefined,
      open: [`machine places: notes.folder: SPEC_VAULT_DIR names ${missing}, which does not exist; unset SPEC_VAULT_DIR or point it at an existing path`],
    });
  });

  it('names a set variable that names a missing notes folder over a full user file, and does not say every place set', () => {
    const box = placesBox('wsl', undefined);
    stagedWslHome(box);
    installMachine(box.context, { check: false });
    const missing = join(box.home, 'iCloud', 'Manager');
    box.context.env.SPEC_VAULT_DIR = missing;
    box.lines.length = 0;

    installMachine(box.context, { check: true });

    expect(lineOf(box.lines, 'machine places')).toBe(`machine places: wsl, missing notes.folder SPEC_VAULT_DIR names ${missing}, which does not exist`);
  });

  it('checks only the notes folder of a set variable over a full user file, as the run does', () => {
    const box = placesBox('wsl', undefined);
    stagedWslHome(box);
    installMachine(box.context, { check: false });
    box.context.env.SPEC_RUN_CLAUDE_HOME = join(box.home, 'missing-claude');
    box.context.env.SPEC_RUN_CLAUDE_PATH = join(box.home, 'missing-claude', 'claude');
    box.lines.length = 0;

    installMachine(box.context, { check: true });

    expect(lineOf(box.lines, 'machine places')).toBe('machine places: wsl, every place set');
  });

  it('proposes the table paths and the paths of a set list variable', () => {
    const box = placesBox('linux', undefined);
    box.context.env.SPEC_RUN_MANAGED_SETTINGS = join(box.home, 'admin', 'managed-settings.json');

    installMachine(box.context, { check: true });

    expect(lineOf(box.lines, 'machine places')).toContain(
      `machine.managedSettings proposed /etc/claude-code/managed-settings.json, /etc/claude-code/managed-settings.d, ${join(box.home, 'admin', 'managed-settings.json')};`,
    );
  });

  it('proposes no SPEC_VAULT_DIR for notes.folder under the folder backend', () => {
    const box = placesBox('linux', undefined);
    mkdirSync(join(box.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(box.home, '.config', 'spec-run', 'config.yaml'), 'notes:\n  backend: folder\n');
    box.context.env.SPEC_VAULT_DIR = join(box.home, 'vault-elsewhere');

    installMachine(box.context, { check: true });

    expect(lineOf(box.lines, 'machine places')).not.toContain('vault-elsewhere');
  });
});
