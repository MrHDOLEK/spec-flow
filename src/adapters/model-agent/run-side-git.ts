import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { CallFactsReader, CallJudge } from '../../processes/spec-flow/values/index.ts';
import type { Environment } from '../../lib/child-environment/index.ts';
import { RUN_SIDE_COMMANDS } from './agent-tool-rules.ts';

export const NO_HOOKS = '/dev/null';
export const REPOSITORY_HOOKS_KEY = 'agents.repoHooks';

const GIT_VARIABLE = /^GIT_/;
const OUTPUT_LIMIT = 20_000;
const END_OF_OPTIONS = '--';
const LONG_OPTION = '--';
const CONFIG_LETTER = 'c';
const PROGRAM_OPTIONS = ['--upload-pack', '--receive-pack', '--exec'];
const REPOSITORY_OPTIONS = ['--repo', '--multiple'];
const REMOTE_COMMANDS: ReadonlySet<string> = new Set(['git_fetch', 'git_push']);
const GH_READS: ReadonlyMap<string, readonly string[]> = new Map([
  ['issue', ['list', 'view', 'status']],
  ['pr', ['list', 'view', 'status', 'diff', 'checks']],
]);

export type RunSideGit = { worktree: string; gitDir: string; hooksPath: string; env: Environment; remotes: readonly string[]; redact(text: string): string };

export type RunSideAnswer = { code: number; output: string };

const run = promisify(execFile);

export function globalHooksPath(facts: CallFactsReader, home: string, cwd: string): string {
  return facts.gitText(cwd, ['config', '--global', '--type=path', '--get', 'core.hooksPath'], { HOME: home }) || NO_HOOKS;
}

export function configuredRemotes(facts: CallFactsReader, worktree: string): string[] {
  return (facts.gitText(worktree, ['remote']) ?? '').split('\n').filter((line) => line !== '');
}

export function recordedGitDir(facts: CallFactsReader, holdsReal: CallJudge['holdsReal'], worktree: string, commonFolder: string): string | { refused: string } {
  const gitDir = facts.gitText(worktree, ['rev-parse', '--absolute-git-dir']);
  if (gitDir === undefined) return { refused: `${worktree} is not a git worktree` };
  if (!holdsReal(commonFolder, gitDir)) return { refused: `the git folder of ${worktree}, ${gitDir}, lies outside ${commonFolder}` };
  return gitDir;
}

function pinnedConfig(git: RunSideGit): [string, string][] {
  return [
    ['core.hooksPath', git.hooksPath],
    ['core.sshCommand', ''],
    ['core.fsmonitor', 'false'],
    [REPOSITORY_HOOKS_KEY, ''],
  ];
}

function longOptionHit(arg: string, options: readonly string[]): string | undefined {
  if (!arg.startsWith(LONG_OPTION) || arg === END_OF_OPTIONS) return undefined;
  const name = arg.split('=')[0] ?? arg;
  return options.find((option) => option.startsWith(name));
}

function shortConfigHit(arg: string): string | undefined {
  return arg.startsWith('-') && !arg.startsWith(LONG_OPTION) && arg.slice(1).includes(CONFIG_LETTER) ? `-${CONFIG_LETTER}` : undefined;
}

function ghRefusal(args: readonly string[]): string | undefined {
  const [group = '', verb = ''] = args;
  if (GH_READS.get(group)?.includes(verb)) return undefined;
  const reads = [...GH_READS].map(([name, verbs]) => `${name} ${verbs.join('|')}`).join(', ');
  return `gh runs only ${reads}, not gh ${group} ${verb}`.trimEnd();
}

function remoteRefusal(command: string, args: readonly string[], remotes: readonly string[]): string | undefined {
  const option = args.map((arg) => longOptionHit(arg, REPOSITORY_OPTIONS)).find((hit) => hit !== undefined);
  if (option !== undefined) return `${command} with ${option}, which names a repository the run does not know`;
  if (!args.some((arg) => !arg.startsWith('-'))) return undefined;
  if (remotes.includes(args[0] ?? '')) return undefined;
  return `${command} takes a configured remote as its first argument: ${remotes.join(', ') || 'none configured'}`;
}

export function runSideRefusal(git: Pick<RunSideGit, 'remotes'>, name: string, args: readonly string[]): string | undefined {
  const command = RUN_SIDE_COMMANDS.get(name);
  if (command === undefined) return `a run-side command the run does not know: ${name}`;
  if (name === 'gh') return ghRefusal(args);
  const program = args.map((arg) => longOptionHit(arg, PROGRAM_OPTIONS) ?? shortConfigHit(arg)).find((hit) => hit !== undefined);
  if (program !== undefined) return `${command} with ${program}, which runs a program on the host`;
  return REMOTE_COMMANDS.has(name) ? remoteRefusal(command, args, git.remotes) : undefined;
}

export function runSideGitArgs(git: RunSideGit, subcommand: string, args: readonly string[]): string[] {
  return ['--git-dir', git.gitDir, '--work-tree', git.worktree, ...pinnedConfig(git).flatMap(([key, value]) => ['-c', `${key}=${value}`]), subcommand, ...args];
}

function cleanEnvironment(git: RunSideGit): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(git.env).filter(([name]) => !GIT_VARIABLE.test(name))) as NodeJS.ProcessEnv;
}

function ghEnvironment(git: RunSideGit): NodeJS.ProcessEnv {
  const pinned = pinnedConfig(git);
  return {
    ...cleanEnvironment(git),
    GIT_DIR: git.gitDir,
    GIT_WORK_TREE: git.worktree,
    GIT_CONFIG_COUNT: String(pinned.length),
    ...Object.fromEntries(pinned.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
  };
}

export function runSideOutput(git: RunSideGit, text: string): string {
  return git.redact(text).slice(-OUTPUT_LIMIT);
}

export async function runSide(git: RunSideGit, name: string, args: readonly string[]): Promise<RunSideAnswer> {
  const refused = runSideRefusal(git, name, args);
  if (refused !== undefined) return { code: 1, output: `refused: ${refused}` };
  const subcommand = RUN_SIDE_COMMANDS.get(name)?.split(' ')[1];
  const [file, words, env] = name === 'gh' ? ['gh', [...args], ghEnvironment(git)] : ['git', runSideGitArgs(git, subcommand ?? '', args), cleanEnvironment(git)];
  try {
    const { stdout, stderr } = await run(file, words, { cwd: git.worktree, env, maxBuffer: 10 * 1024 * 1024 });
    return { code: 0, output: runSideOutput(git, `${stdout}${stderr}`) };
  } catch (error) {
    const failed = error as { code?: unknown; stdout?: string; stderr?: string; message?: string };
    return { code: typeof failed.code === 'number' ? failed.code : 1, output: runSideOutput(git, `${failed.stdout ?? ''}${failed.stderr ?? failed.message ?? ''}`) };
  }
}

export function runSideTools(git: RunSideGit) {
  return Object.fromEntries(
    [...RUN_SIDE_COMMANDS].map(([name, command]) => [
      name,
      createTool({
        id: name,
        description: `Run \`${command} <args>\` on the run's side, with the worktree's git folder and the owner's hooks. The shell in your sandbox cannot write git.`,
        inputSchema: z.object({ args: z.array(z.string()) }),
        execute: async (input: { args: string[] }) => {
          const answer = await runSide(git, name, input.args);
          return `exit ${answer.code}\n${answer.output}`;
        },
      }),
    ]),
  );
}
