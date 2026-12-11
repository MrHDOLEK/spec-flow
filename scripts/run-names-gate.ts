import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { claudeHome } from '#adapters/coding-agent/claude-home.fixture.ts';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { scriptedClaude } from '#adapters/coding-agent/scripted-claude.fixture.ts';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { SERVE_TOKEN_NAME } from '#adapters/run-server-client';
import { configureFilePath } from '#adapters/secret-store';
import { ACTOR_NAMES, actorProfile, loadConfiguration, userFile } from '#adapters/settings-files';
import { SystemClock } from '#lib/clock';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';
import { installPath } from '#lib/install-root';
import { SecretRedactor } from '#lib/secret-redaction';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { runStatePlaces } from '#processes/spec-flow/values';
import { xdgFolders } from '#lib/xdg-folders';

const CLI = installPath('src', 'cli.ts');
const GATE_FOLDER = 'spec-run-names-gate';
const ID_PREFIX = 'ZZ';
const TITLE = ['Name', 'the', 'run'];
const HOLD_SECONDS = 20;
const SERVE_HOST = '127.0.0.1';
const TOKEN_BYTES = 24;
const PRIVATE_FILE = 0o600;
const PLAN_HEADING = '## Plan\n\n';
const PLAN = [
  '**Delivers:** the gate stand-in · **Built by:** orchestrator over 2 agents (S1, S2) · **Extra file:** none · **ADR:** none',
  '',
  '**S1 Names**',
  '',
  '- [ ] 1. names',
  '',
  '**S2 Titles**',
  '',
  '- [ ] 2. titles',
  '',
  '',
].join('\n');
const HOOK = '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n- **Plans:** none. The spec file is the plan.\n- **Worktree:** no\n';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=spec-run gate', '-c', 'user.email=spec-run@gate.invalid'];
const KEPT_NAMES: readonly string[] = ['PATH', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'TMPDIR', 'PI_PROGRAM_STATUS', 'TERM_PROGRAM'];
const KEPT_PREFIXES: readonly string[] = ['REX_', 'HC_'];
const NIX_SHELL_TEMPORARY = /^nix-shell[.-]/;
const HOST_HOME_PARTS: readonly string[] = ['.config/herdr-app', '.config/herdr-core', '.local/state/herdr-core', '.local/bin/herdr-core'];
const SHORT_HOME_FOLDER = '/tmp';
const SHORT_HOME_PREFIX = 'spec-run-gate-';

type GatePlace = { specId: string; root: string; home: string; repo: string; notes: string };

function gateBase(): string {
  const temporary = realpathSync(tmpdir());
  const nixShellTop = process.env.NIX_BUILD_TOP;
  const inNixShell = nixShellTop !== undefined && realpathSync(nixShellTop) === temporary && NIX_SHELL_TEMPORARY.test(basename(temporary));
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

function existingPlace(specId: string): GatePlace {
  const place = placeOf(gateBase(), specId);
  if (!existsSync(place.repo)) throw new Error(`run-names-gate: no scratch spec ${specId} in ${place.root}`);
  return place;
}

function git(repo: string, args: string[]): void {
  const answer = spawnSync('git', ['-C', repo, ...QUIET_GIT, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`run-names-gate: git ${args.join(' ')}: ${answer.stderr}`);
}

function configurationText(home: string, notes: string, servePort: number | undefined): string {
  const serve = servePort === undefined ? [] : ['serve:', `  host: ${SERVE_HOST}`, `  port: ${servePort}`];
  return ['notes:', '  backend: folder', `  folder: ${notes}`, 'secrets:', '  source: file', '  checkModelInput: false', 'limits:', '  permissionMinutes: 1', 'desk:', '  on: false', ...serve, ''].join('\n') + standInMachineText(home);
}

function madePlace(place: GatePlace, servePort: number | undefined): void {
  for (const folder of [dirname(userFile(xdgFolders({}, place.home).configuration)), join(place.repo, 'docs', 'specs'), place.notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(userFile(xdgFolders({}, place.home).configuration), configurationText(place.home, place.notes, servePort));
  writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), HOOK);
  git(place.repo, ['init', '-q', '-b', 'main']);
  git(place.repo, ['add', 'docs/specs/README.md']);
  git(place.repo, ['commit', '-q', '-m', 'docs: hook']);
}

function keptName(name: string): boolean {
  return KEPT_NAMES.includes(name) || KEPT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function linked(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function hostHome(place: GatePlace): string {
  const owner = homedir();
  for (const part of HOST_HOME_PARTS) {
    const target = join(owner, part);
    const link = join(place.home, part);
    if (!existsSync(target) || linked(link)) continue;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
  }
  const short = join(SHORT_HOME_FOLDER, `${SHORT_HOME_PREFIX}${place.specId}`);
  rmSync(short, { force: true });
  symlinkSync(place.home, short);
  return short;
}

function runEnvironment(place: GatePlace, holdSeconds: number): NodeJS.ProcessEnv {
  const { configuration } = loadConfiguration({ home: place.home, cwd: place.repo, env: {} });
  const plugins = [...new Set(ACTOR_NAMES.flatMap((actor) => actorProfile(configuration, actor).plugins))];
  const kept = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => value !== undefined && keptName(name)));
  return {
    ...kept,
    HOME: hostHome(place),
    SPEC_LOCK_DIR: join(place.root, 'locks'),
    SPEC_RUN_CLAUDE_HOME: claudeHome(plugins.map((name) => ({ name, enabled: true }))),
    SPEC_RUN_CLAUDE_PATH: scriptedClaude(join(place.root, 'bin'), { holdSeconds }),
    ...COMMIT_IDENTITY,
  };
}

function quietRun(place: GatePlace, env: NodeJS.ProcessEnv, args: string[]): void {
  const answer = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`run-names-gate: spec-run ${args.join(' ')}: ${answer.stderr}`);
}

function shownRun(place: GatePlace, env: NodeJS.ProcessEnv, args: string[]): number {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, stdio: 'inherit' }).status ?? 1;
}

function plannedSpec(place: GatePlace): void {
  const folder = join(place.repo, 'docs', 'specs');
  const name = readdirSync(folder).find((file) => file.startsWith(`${place.specId}-`) && file.endsWith('.md'));
  if (name === undefined) throw new Error(`run-names-gate: no spec file of ${place.specId} in ${folder}`);
  const text = readFileSync(join(folder, name), 'utf8');
  if (!text.includes(PLAN_HEADING)) throw new Error(`run-names-gate: ${name} has no ${PLAN_HEADING.trim()}`);
  writeFileSync(join(folder, name), text.replace(PLAN_HEADING, `${PLAN_HEADING}${PLAN}`));
}

function openedPlace(holdSeconds: number, servePort?: number): { place: GatePlace; env: NodeJS.ProcessEnv } {
  const base = gateBase();
  const place = placeOf(base, takenSpecId(base));
  madePlace(place, servePort);
  const env = runEnvironment(place, holdSeconds);
  quietRun(place, env, ['board', 'init']);
  quietRun(place, env, ['new', '--no-start', place.specId, ...TITLE]);
  plannedSpec(place);
  process.stderr.write(`run-names-gate: scratch spec ${place.specId} in ${place.root}\n`);
  return { place, env };
}

function started(holdSeconds: number): number {
  const { place, env } = openedPlace(holdSeconds);
  return shownRun(place, env, ['start', place.specId]);
}

function resumed(specId: string, holdSeconds: number): number {
  const place = existingPlace(specId);
  return shownRun(place, runEnvironment(place, holdSeconds), ['resume', specId]);
}

async function shownRow(specId: string): Promise<number> {
  const place = existingPlace(specId);
  const stores = new DatabaseExecutionStores({ url: runStatePlaces(xdgFolders({}, place.home).state).storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
  const row = await runStoreOf(stores)
    .latest(specId)
    .finally(() => stores.close());
  if (row === undefined) {
    process.stderr.write(`run-names-gate: no run row of ${specId}\n`);
    return 1;
  }
  process.stdout.write(`runName: ${row.runName ?? 'none'}\n`);
  return 0;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, SERVE_HOST, () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function quoted(word: string): string {
  return `'${word}'`;
}

function attachLine(place: GatePlace, env: NodeJS.ProcessEnv, url: string): string {
  const names = ['HOME', 'SPEC_LOCK_DIR'].map((name) => `${name}=${quoted(env[name] ?? '')}`);
  return `cd ${quoted(place.repo)} && env ${names.join(' ')} ${quoted(process.execPath)} ${quoted(CLI)} start ${place.specId} --server ${url}`;
}

async function served(holdSeconds: number): Promise<number> {
  const port = await freePort();
  const { place, env } = openedPlace(holdSeconds, port);
  writeFileSync(configureFilePath(xdgFolders({}, place.home).configuration), `${SERVE_TOKEN_NAME}=${randomBytes(TOKEN_BYTES).toString('hex')}\n`, { mode: PRIVATE_FILE });
  process.stderr.write(`run-names-gate: in a second pane, run this attach line:\n${attachLine(place, env, `http://${SERVE_HOST}:${port}`)}\n`);
  return shownRun(place, env, ['serve']);
}

const { values } = parseArgs({
  options: {
    resume: { type: 'string' },
    row: { type: 'string' },
    serve: { type: 'boolean', default: false },
    'no-hold': { type: 'boolean', default: false },
  },
});
const holdSeconds = values['no-hold'] ? 0 : HOLD_SECONDS;
if (values.row !== undefined) process.exitCode = await shownRow(values.row);
else if (values.resume !== undefined) process.exitCode = resumed(values.resume, holdSeconds);
else if (values.serve) process.exitCode = await served(holdSeconds);
else process.exitCode = started(holdSeconds);
