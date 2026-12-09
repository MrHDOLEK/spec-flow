export const PLAN_SECTION_HEADING = '## Plan';

export function keptSliceLine(slice: string, path: string, why: string): string {
  return `slice worktree kept: ${slice}: ${path}: ${why}`;
}

export function sliceBranchOf(branch: string, slice: string): string {
  return `${branch}-${slice.toLowerCase()}`;
}

export function sliceWorktreeName(repositoryName: string, branch: string, slice: string): string {
  return `${repositoryName}-${sliceBranchOf(branch, slice)}`;
}

export const SLICE_KEPT = {
  uncommitted: 'uncommitted files',
  removeRefused: 'git worktree remove refused',
  notJoined: (branch: string) => `commits not in ${branch}`,
  notMerged: (sliceBranch: string, head: string | undefined, repository: string) =>
    `${sliceBranch} is not merged into ${head ?? 'a detached HEAD'}, the branch ${repository} has checked out`,
  branchKept: (sliceBranch: string) => `worktree removed, branch kept: git branch -d ${sliceBranch} refused`,
} as const;

export function sliceWorktreeRefused(path: string, refusal: string): string {
  return `git worktree add ${path} failed: ${refusal.trim()}`;
}
