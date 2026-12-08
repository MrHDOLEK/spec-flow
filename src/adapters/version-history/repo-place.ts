import { branchTagOf, isDefaultBranch, type RepoPlace, repoPlaceAt } from '../../processes/spec-flow/values/index.ts';
import { guardedGit } from './guarded-git.ts';

export type GitAnswer = { code: number; stdout: string; stderr: string };

export function git(dir: string, args: string[]): GitAnswer {
  const answer = guardedGit(dir, args);
  return { code: answer.code, stdout: answer.stdout.replace(/\n+$/, ''), stderr: answer.stderr.replace(/\n+$/, '') };
}

export { branchTagOf };

export function repoPlace(cwd: string, specRootOverride?: string): RepoPlace {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  const repo = top.code === 0 && top.stdout ? top.stdout : cwd;
  const current = git(repo, ['branch', '--show-current']);
  const branch = current.code === 0 ? current.stdout : '-';
  return repoPlaceAt(repo, branch, specRootOverride);
}

export function defaultBranchOf(repo: string): string {
  const head = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return head.code === 0 && head.stdout ? head.stdout.replace(/^origin\//, '') : 'main';
}

export function onDefaultBranch(place: RepoPlace): boolean {
  return isDefaultBranch(place.branch, defaultBranchOf(place.repo));
}

export function gitCommonDir(repo: string): string | undefined {
  const common = git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common.code === 0 && common.stdout ? common.stdout : undefined;
}
