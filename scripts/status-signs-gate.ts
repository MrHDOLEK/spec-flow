import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { claudeHome } from '#adapters/coding-agent/claude-home.fixture.ts';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { SIGNS_COMMAND, scriptedClaude } from '#adapters/coding-agent/scripted-claude.fixture.ts';
import { ACTOR_NAMES, actorProfile, loadConfiguration, userFile } from '#adapters/settings-files';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';
import { installPath } from '#lib/install-root';
import { xdgFolders } from '#lib/xdg-folders';

const CLI = installPath('src', 'cli.ts');
const GATE_FOLDER = 'spec-run-signs-gate';
const ID_PREFIX = 'ZZ';
const TITLE = ['Show', 'the', 'state', 'signs'];
const HOOK = '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n- **Plans:** none. The spec file is the plan.\n- **Worktree:** no\n';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=spec-run gate', '-c', 'user.email=spec-run@gate.invalid'];
const KEPT_NAMES: readonly string[] = ['PATH', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'TMPDIR', 'PI_PROGRAM_STATUS'];

type GatePlace = { specId: string; root: string; home: string; repo: string; notes: string };

function gateBase(): string {
  const temporary = realpathSync(tmpdir());
  const nixShellTop = process.env.NIX_BUILD_TOP;
  const inNixShell = nixShellTop !== undefined && realpathSync(nixShellTop) === temporary && basename(temporary).startsWith('nix-shell.');
  return join(inNixShell ? dirname(temporary) : temporary, GATE_FOLDER);
}

function takenSpecId(base: string): string {
  mkdirSync(base, { recursive: true });
  const numbers = readdirSync(base).map((name) => Number(name.slice(ID_PREFIX.length + 1)));
  for (let number = Math.max(0, ...numbers.filter(Number.isInteger)) + 1; ; number += 1) {
    const specId = `${ID_PREFIX}-${number}`;
    try {
      mkdirSync(join(base, specId));
      return specId;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

function placeOf(base: string, specId: string): GatePlace {
  const root = join(base, specId);
  return { specId, root, home: join(root, 'home'), repo: join(root, 'repo'), notes: join(root, 'notes') };
}

function git(repo: string, args: string[]): void {
  const answer = spawnSync('git', ['-C', repo, ...QUIET_GIT, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`status-signs-gate: git ${args.join(' ')}: ${answer.stderr}`);
}

function configurationText(home: string, notes: string): string {
  return `${[
    'notes:',
    '  backend: folder',
    `  folder: ${notes}`,
    'secrets:',
    '  source: file',
    '  checkModelInput: false',
    'limits:',
    '  permissionMinutes: 1',
    'rules:',
    '  ask:',
    `    - "Bash(${SIGNS_COMMAND})"`,
    '',
  ].join('\n')}${standInMachineText(home)}`;
}

function madePlace(place: GatePlace): void {
  for (const folder of [dirname(userFile(xdgFolders({}, place.home).configuration)), join(place.repo, 'docs', 'specs'), place.notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(userFile(xdgFolders({}, place.home).configuration), configurationText(place.home, place.notes));
  writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), HOOK);
  git(place.repo, ['init', '-q', '-b', 'main']);
  git(place.repo, ['add', 'docs/specs/README.md']);
  git(place.repo, ['commit', '-q', '-m', 'docs: hook']);
}

function runEnvironment(place: GatePlace, signs: boolean): NodeJS.ProcessEnv {
  const { configuration } = loadConfiguration({ home: place.home, cwd: place.repo, env: {} });
  const plugins = [...new Set(ACTOR_NAMES.flatMap((actor) => actorProfile(configuration, actor).plugins))];
  const kept = Object.fromEntries(KEPT_NAMES.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  return {
    ...kept,
    HOME: place.home,
    SPEC_LOCK_DIR: join(place.root, 'locks'),
    SPEC_RUN_CLAUDE_HOME: claudeHome(plugins.map((name) => ({ name, enabled: true }))),
    SPEC_RUN_CLAUDE_PATH: scriptedClaude(join(place.root, 'bin'), { signs }),
    ...COMMIT_IDENTITY,
  };
}

function quietRun(place: GatePlace, env: NodeJS.ProcessEnv, args: string[]): void {
  const answer = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`status-signs-gate: spec-run ${args.join(' ')}: ${answer.stderr}`);
}

function shownRun(place: GatePlace, env: NodeJS.ProcessEnv, args: string[]): number {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, stdio: 'inherit' }).status ?? 1;
}

function started(signs: boolean): number {
  const base = gateBase();
  const place = placeOf(base, takenSpecId(base));
  madePlace(place);
  const env = runEnvironment(place, signs);
  quietRun(place, env, ['board', 'init']);
  quietRun(place, env, ['new', place.specId, ...TITLE]);
  process.stderr.write(`status-signs-gate: scratch spec ${place.specId} in ${place.root}\n`);
  return shownRun(place, env, ['start', place.specId]);
}

function resumed(specId: string): number {
  const place = placeOf(gateBase(), specId);
  if (!existsSync(place.repo)) throw new Error(`status-signs-gate: no scratch spec ${specId} in ${place.root}`);
  return shownRun(place, runEnvironment(place, true), ['resume', specId]);
}

const { values } = parseArgs({ options: { resume: { type: 'string' }, 'no-prompts': { type: 'boolean', default: false } } });
process.exitCode = values.resume === undefined ? started(!values['no-prompts']) : resumed(values.resume);
