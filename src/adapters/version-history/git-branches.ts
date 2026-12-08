import { FlowFailure, type RepoPlace } from '../../processes/spec-flow/values/index.ts';
import { branchTagOf, git, repoPlace } from './repo-place.ts';
import { inLinkedWorktree, worktreeOpen } from './worktree-place.ts';

function switched(place: RepoPlace, branch: string): RepoPlace {
  const answer = git(place.repo, ['switch', '-q', '-c', branch]);
  if (answer.code !== 0) throw new FlowFailure(`no spec opened: git switch -c ${branch} failed: ${answer.stderr}`);
  return { ...place, branch, branchTag: branchTagOf(branch) };
}

export const gitBranches = {
  current: repoPlace,
  switched,
  inLinkedWorktree,
  worktreeOpened: worktreeOpen,
};
