import { basename, join } from 'node:path';
import { guardedGit } from './guarded-git.ts';

export type GitAnswer = { code: number; stdout: string; stderr: string };

export function git(dir: string, args: string[]): GitAnswer {
  const answer = guardedGit(dir, args);
  return { code: answer.code, stdout: answer.stdout.replace(/\n+$/, ''), stderr: answer.stderr.replace(/\n+$/, '') };
}

export type RepoPlace = {
  repo: string;
  repoName: string;
  specRoot: string;
  branch: string;
  branchTag: string;
  specRootOverride: string | undefined;
};

export function branchTagOf(branch: string): string {
  return branch.replaceAll('/', '-');
}

export function repoPlace(cwd: string, specRootOverride?: string): RepoPlace {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  const repo = top.code === 0 && top.stdout ? top.stdout : cwd;
  const current = git(repo, ['branch', '--show-current']);
  const branch = current.code === 0 ? current.stdout : '-';
  return {
    repo,
    repoName: basename(repo),
    specRoot: specRootOverride || join(repo, 'docs', 'specs'),
    branch,
    branchTag: branchTagOf(branch),
    specRootOverride: specRootOverride || undefined,
  };
}

export function defaultBranchOf(repo: string): string {
  const head = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return head.code === 0 && head.stdout ? head.stdout.replace(/^origin\//, '') : 'main';
}

export function onDefaultBranch(place: RepoPlace): boolean {
  return ['main', 'master', defaultBranchOf(place.repo)].includes(place.branch);
}

export function gitCommonDir(repo: string): string | undefined {
  const common = git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common.code === 0 && common.stdout ? common.stdout : undefined;
}
