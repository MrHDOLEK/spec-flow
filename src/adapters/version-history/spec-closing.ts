import type { SpecClosing } from '../../processes/spec-flow/io/index.ts';
import { openPullRequest } from './pull-request.ts';
import { commitClosedSpec, mainCheckoutOf, worktreeClose } from './worktree-place.ts';

export const gitSpecClosing: SpecClosing = {
  commitSpec: async (repo, specPath, id) => commitClosedSpec(repo, specPath, id),
  pullRequest: async (place, text) => openPullRequest(place, text),
  mainCheckout: async (repo) => mainCheckoutOf(repo),
  closeWorktree: async (repo, branch) => worktreeClose(repo, branch),
};
