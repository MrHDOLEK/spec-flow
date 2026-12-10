import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';
import { repositoryRoot } from './run-configuration.ts';

const TOOL_FOLDER = 'spec-run';
const SKILLS_FOLDER = 'apm';

const STEERING_ROOTS = [
  { variable: 'XDG_CONFIG_HOME', root: 'configuration', folders: [[TOOL_FOLDER]] },
  { variable: 'XDG_DATA_HOME', root: 'data', folders: [[TOOL_FOLDER], [TOOL_FOLDER, SKILLS_FOLDER]] },
] as const;

function realPlace(path: string): string {
  let existing = path;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return path;
    existing = parent;
  }
  return join(realpathSync(existing), relative(existing, path));
}

function holdingRepository(folder: string): string | undefined {
  return repositoryRoot(folder) ?? repositoryRoot(realPlace(folder));
}

export function toolRootRefusal(env: Environment, home: string): string | undefined {
  const roots = xdgFolders(env, home);
  for (const { variable, root, folders } of STEERING_ROOTS) {
    const value = env[variable];
    if (value === undefined || !isAbsolute(value)) continue;
    const folder = roots[root];
    const repository = folders.map((parts) => holdingRepository(join(folder, ...parts))).find((found) => found !== undefined);
    if (repository !== undefined) return `${variable} puts the ${root} root ${folder} inside the repository ${repository}: point ${variable} outside every repository and worktree`;
  }
  return undefined;
}
