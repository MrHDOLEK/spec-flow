import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const OWN_PLACE = join('src', 'lib', 'install-root');

function installRootAbove(folder: string): string {
  for (let candidate = folder; ; candidate = dirname(candidate)) {
    if (existsSync(join(candidate, OWN_PLACE))) return candidate;
    if (dirname(candidate) === candidate) throw new Error(`no install root above ${folder}: no folder holds ${OWN_PLACE}`);
  }
}

export const INSTALL_ROOT = installRootAbove(import.meta.dirname);

export function installPath(...segments: string[]): string {
  return join(INSTALL_ROOT, ...segments);
}
