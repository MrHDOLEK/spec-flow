import { readFileSync, writeFileSync } from 'node:fs';
import { alignedMarkdown } from '../lib/markdown-sections/index.ts';

export function alignFileTables(path: string): number {
  const { text, tables } = alignedMarkdown(readFileSync(path, 'utf8'));
  if (tables > 0) writeFileSync(path, text);
  return tables;
}
