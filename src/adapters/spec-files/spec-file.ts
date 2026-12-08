import { readFileSync, writeFileSync } from 'node:fs';
import { fileText, linesOf } from '../../processes/spec-flow/values/index.ts';

export { fieldOf, frontmatterHas, linesOf, mapFrontmatter, withFlags } from '../../processes/spec-flow/values/index.ts';

export function readSpecLines(path: string): string[] {
  return linesOf(readFileSync(path, 'utf8'));
}

export function writeSpecLines(path: string, lines: string[]): void {
  writeFileSync(path, fileText(lines));
}
