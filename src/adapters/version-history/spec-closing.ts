import type { GitCommands } from '../../lib/git-commands/index.ts';
import type { SpecClosing } from '../../processes/spec-flow/io/index.ts';
import { openPullRequest } from './pull-request.ts';
import { commitClosedSpec, mainCheckoutOf, worktreeClose } from './worktree-place.ts';

export function gitSpecClosing(git: GitCommands, env: NodeJS.ProcessEnv): SpecClosing {
  return {
    commitSpec: (repo, specPath, id) => commitClosedSpec(git, repo, specPath, id),
    pullRequest: (place, text) => openPullRequest(git, env, place, text),
    mainCheckout: (repo) => mainCheckoutOf(git, repo),
    closeWorktree: (repo, branch) => worktreeClose(git, repo, branch),
  };
}
