import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

function resolvedLinks(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function realPlace(path: string): string {
  let existing = path;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return path;
    existing = parent;
  }
  return join(resolvedLinks(existing), relative(existing, path));
}
