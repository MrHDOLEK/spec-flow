import { join } from 'node:path';
import { gitRead } from './git-read.ts';
import { gitHookPlaces } from './git-hook-places.ts';
import type { LaunchFacts, StepGitFacts } from '../../processes/spec-flow/values/index.ts';

export function stepGitFacts(cwd: string): StepGitFacts {
  const worktree = gitRead(cwd, ['rev-parse', '--show-toplevel']) ?? cwd;
  const gitDir = gitRead(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']) ?? join(worktree, '.git');
  return { worktree, gitDir };
}

export function launchGitFacts(cwd: string, home: string): Pick<LaunchFacts, 'worktree' | 'hookPlaces'> {
  return { worktree: gitRead(cwd, ['rev-parse', '--show-toplevel']) ?? cwd, hookPlaces: gitHookPlaces({ home, cwd }) };
}
