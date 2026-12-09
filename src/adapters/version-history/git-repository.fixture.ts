import type { GitCommands } from '../../lib/git-commands/index.ts';
import { SpawnedGit } from '../../lib/git-commands/index.ts';
import { programGroups } from '../../lib/spawned-programs/index.ts';
import { GuardedGit } from './guarded-git.ts';
import { type GitAnswer, gitAnswer } from './repo-place.ts';

export function guardedTestGit(environment: NodeJS.ProcessEnv = process.env): GitCommands {
  return new GuardedGit(new SpawnedGit(programGroups(), environment), environment);
}

export function gitIn(dir: string, args: readonly string[]): Promise<GitAnswer> {
  return gitAnswer(guardedTestGit(), dir, args);
}
