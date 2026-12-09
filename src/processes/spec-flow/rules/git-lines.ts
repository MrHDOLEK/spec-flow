import type { CallFactsReader, GitOverrides } from '../values/index.ts';

export function gitLines(facts: CallFactsReader, cwd: string, args: readonly string[], overrides: GitOverrides = {}): string[] {
  return (facts.gitText(cwd, args, overrides) ?? '').split('\n').filter((line) => line !== '');
}
