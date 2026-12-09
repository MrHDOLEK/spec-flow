import type { GitCommands } from '../../lib/git-commands/index.ts';
import type { Branches } from '../../processes/spec-flow/io/index.ts';
import { FlowFailure, type RepoPlace } from '../../processes/spec-flow/values/index.ts';
import { branchTagOf, gitAnswer, repoPlace } from './repo-place.ts';
import { inLinkedWorktree, worktreeOpen } from './worktree-place.ts';

async function switched(git: GitCommands, place: RepoPlace, branch: string): Promise<RepoPlace> {
  const answer = await gitAnswer(git, place.repo, ['switch', '-q', '-c', branch]);
  if (answer.code !== 0) throw new FlowFailure(`no spec opened: git switch -c ${branch} failed: ${answer.stderr}`);
  return { ...place, branch, branchTag: branchTagOf(branch) };
}

export function gitBranches(git: GitCommands): Branches {
  return {
    current: (cwd, specRootOverride) => repoPlace(git, cwd, specRootOverride),
    switched: (place, branch) => switched(git, place, branch),
    inLinkedWorktree: (repo) => inLinkedWorktree(git, repo),
    worktreeOpened: (place, branch) => worktreeOpen(git, place, branch),
  };
}
