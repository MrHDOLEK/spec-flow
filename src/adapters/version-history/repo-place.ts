import type { GitCommands } from '../../lib/git-commands/index.ts';
import { branchTagOf, isDefaultBranch, type RepoPlace, repoPlaceAt } from '../../processes/spec-flow/values/index.ts';

export type GitAnswer = { code: number; stdout: string; stderr: string };

const TRAILING_NEWLINES = /\n+$/;

export async function gitAnswer(git: GitCommands, dir: string, args: readonly string[]): Promise<GitAnswer> {
  const reply = await git.run(args, { cwd: dir });
  return { code: reply.code, stdout: reply.stdout.replace(TRAILING_NEWLINES, ''), stderr: reply.stderr.replace(TRAILING_NEWLINES, '') };
}

export { branchTagOf };

export async function repoPlace(git: GitCommands, cwd: string, specRootOverride?: string): Promise<RepoPlace> {
  const top = await gitAnswer(git, cwd, ['rev-parse', '--show-toplevel']);
  const repo = top.code === 0 && top.stdout ? top.stdout : cwd;
  const current = await gitAnswer(git, repo, ['branch', '--show-current']);
  const branch = current.code === 0 ? current.stdout : '-';
  return repoPlaceAt(repo, branch, specRootOverride);
}

async function defaultBranchOf(git: GitCommands, repo: string): Promise<string> {
  const head = await gitAnswer(git, repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return head.code === 0 && head.stdout ? head.stdout.replace(/^origin\//, '') : 'main';
}

export async function onDefaultBranch(git: GitCommands, place: RepoPlace): Promise<boolean> {
  return isDefaultBranch(place.branch, await defaultBranchOf(git, place.repo));
}

export async function gitCommonDir(git: GitCommands, repo: string): Promise<string | undefined> {
  const common = await gitAnswer(git, repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common.code === 0 && common.stdout ? common.stdout : undefined;
}
