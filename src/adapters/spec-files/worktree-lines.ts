import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fieldOf, linesOf, mapFrontmatter, readSpecLines, writeSpecLines } from './spec-file.ts';

export type WorktreeWord = 'worktree' | 'noworktree' | '';

export const DEDICATED_LINE = 'worktree: dedicated';

export function worktreeWanted(specRoot: string, word: WorktreeWord): boolean {
  if (word === 'worktree') return true;
  if (word === 'noworktree') return false;
  const readme = join(specRoot, 'README.md');
  return existsSync(readme) && linesOf(readFileSync(readme, 'utf8')).some((line) => /^- \*\*Worktree:\*\* *yes$/.test(line));
}

export function markDedicated(specPath: string): void {
  const lines = readSpecLines(specPath);
  if (lines.includes(DEDICATED_LINE)) return;
  writeSpecLines(
    specPath,
    mapFrontmatter(lines, (line) => (line.startsWith('mode: ') ? [line, DEDICATED_LINE] : [line])),
  );
}

export function dedicatedBranchOf(specPath: string): string | undefined {
  const text = readFileSync(specPath, 'utf8');
  return linesOf(text).includes(DEDICATED_LINE) ? fieldOf(text, 'branch') : undefined;
}
