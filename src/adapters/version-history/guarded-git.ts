import { spawnSync } from 'node:child_process';
import { VAULT_KEY_NAME } from '../../core/process-engine/values/index.ts';
import { childEnvironment } from '../../lib/child-environment/index.ts';
import type { GitCommands, GitPlace, GitReply } from '../../lib/git-commands/index.ts';

export const PLANTED_CONFIG_OFF = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-optional-locks'];
const FSMONITOR_OFF = ['-c', 'core.fsmonitor=false', '--no-optional-locks'];
const GIT_VARIABLE = /^GIT_/;
const STEERING_VARIABLE =
  /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|CONFIG|CONFIG_GLOBAL|CONFIG_SYSTEM|CONFIG_NOSYSTEM|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/;
const HOOKED_OR_NETWORK = new Set(['commit', 'push', 'fetch', 'pull', 'merge', 'switch', 'checkout', 'worktree', 'rebase', 'am', 'cherry-pick', 'revert']);

export function readEnvironment(overrides: Readonly<Record<string, string>> = {}, parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const inherited = Object.entries(childEnvironment(parent, undefined, [VAULT_KEY_NAME])).filter(([name]) => !GIT_VARIABLE.test(name));
  return { ...Object.fromEntries(inherited), ...overrides, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' } as NodeJS.ProcessEnv;
}

function hookedEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const inherited = Object.entries(childEnvironment(parent, undefined, [VAULT_KEY_NAME])).filter(([name]) => !STEERING_VARIABLE.test(name));
  return { ...Object.fromEntries(inherited), GIT_OPTIONAL_LOCKS: '0' } as NodeJS.ProcessEnv;
}

export type GuardedGitAnswer = { code: number; stdout: string; stderr: string };

const GLOBALS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path']);

export function gitWords(args: readonly string[]): { globals: string[]; at: number } {
  const globals: string[] = [];
  let at = 0;
  while (at < args.length && (args[at] ?? '').startsWith('-')) {
    const flag = args[at] ?? '';
    const valued = GLOBALS_WITH_VALUE.has(flag);
    globals.push(valued ? `${flag}=${args[at + 1] ?? ''}` : flag);
    at += valued ? 2 : 1;
  }
  return { globals, at };
}

export function subcommandOf(args: readonly string[]): string {
  return args[gitWords(args).at] ?? '';
}

export function runsHooksOrNetwork(args: readonly string[]): boolean {
  return HOOKED_OR_NETWORK.has(subcommandOf(args));
}

function guardedArguments(cwd: string | undefined, args: readonly string[]): string[] {
  return [...(runsHooksOrNetwork(args) ? FSMONITOR_OFF : PLANTED_CONFIG_OFF), ...(cwd === undefined ? [] : ['-C', cwd]), ...args];
}

function guardedEnvironment(args: readonly string[], overrides: Readonly<Record<string, string>>, parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return runsHooksOrNetwork(args) ? hookedEnvironment(parent) : readEnvironment(overrides, parent);
}

export function guardedGit(cwd: string, args: readonly string[], overrides: Readonly<Record<string, string>> = {}): GuardedGitAnswer {
  const answer = spawnSync('git', guardedArguments(cwd, args), {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: guardedEnvironment(args, overrides, process.env),
  });
  return { code: answer.status ?? 1, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' };
}

export class GuardedGit implements GitCommands {
  readonly #git: GitCommands;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(git: GitCommands, environment: NodeJS.ProcessEnv) {
    this.#git = git;
    this.#environment = environment;
  }

  run(args: readonly string[], place: GitPlace = {}): Promise<GitReply> {
    return this.#git.run(guardedArguments(place.cwd, args), { env: guardedEnvironment(args, {}, place.env ?? this.#environment) });
  }
}
