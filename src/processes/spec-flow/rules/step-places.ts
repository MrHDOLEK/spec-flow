import { basename, dirname } from 'node:path';
import type { PathPlaces } from '../../../core/process-engine/values/index.ts';
import type { StepGitFacts } from '../values/index.ts';

const GIT_FOLDER = '.git';

export function stepPlacesOf(facts: StepGitFacts, notes: string, tmp: string): PathPlaces {
  const repository = basename(facts.gitDir) === GIT_FOLDER ? dirname(facts.gitDir) : facts.worktree;
  return { '{tmp}': tmp, '{worktree}': facts.worktree, '{git}': facts.gitDir, '{repository}': repository, '{notes}': notes };
}
