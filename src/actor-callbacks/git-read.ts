import { guardedGit } from '../adapters/version-history/index.ts';

export function gitRead(cwd: string, args: readonly string[], overrides: Readonly<Record<string, string>> = {}): string | undefined {
  const answer = guardedGit(cwd, args, overrides);
  return answer.code === 0 ? answer.stdout.trim() : undefined;
}

export function gitLines(cwd: string, args: readonly string[], overrides: Readonly<Record<string, string>> = {}): string[] {
  return (gitRead(cwd, args, overrides) ?? '').split('\n').filter((line) => line !== '');
}
