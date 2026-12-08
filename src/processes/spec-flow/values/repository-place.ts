import { basename, join } from 'node:path';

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

export function repoPlaceAt(repo: string, branch: string, specRootOverride?: string): RepoPlace {
  return {
    repo,
    repoName: basename(repo),
    specRoot: specRootOverride || join(repo, 'docs', 'specs'),
    branch,
    branchTag: branchTagOf(branch),
    specRootOverride: specRootOverride || undefined,
  };
}
