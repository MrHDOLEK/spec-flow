import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export function notesLintSettings(path: string): Record<string, unknown> {
  return parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}
