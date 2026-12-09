import { guardedGit } from './guarded-git.ts';

export function gitRead(cwd: string, args: readonly string[], overrides: Readonly<Record<string, string>> = {}): string | undefined {
  const answer = guardedGit(cwd, args, overrides);
  return answer.code === 0 ? answer.stdout.trim() : undefined;
}
