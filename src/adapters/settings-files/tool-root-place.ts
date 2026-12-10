import { isAbsolute, join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';
import { realPlace } from './real-place.ts';
import { repositoryRoot } from './run-configuration.ts';

const TOOL_FOLDER = 'spec-run';
const SKILLS_FOLDER = 'apm';

const STEERING_ROOTS = [
  { variable: 'XDG_CONFIG_HOME', root: 'configuration', folders: [[TOOL_FOLDER]] },
  { variable: 'XDG_DATA_HOME', root: 'data', folders: [[TOOL_FOLDER], [TOOL_FOLDER, SKILLS_FOLDER]] },
] as const;

type SteeringRoot = (typeof STEERING_ROOTS)[number];

function folderRefusal({ variable, root }: SteeringRoot, rootFolder: string, folder: string): string | undefined {
  const outside = `point ${variable} outside every repository and worktree`;
  const written = repositoryRoot(folder);
  if (written !== undefined) return `${variable} puts the ${root} root ${rootFolder} inside the repository ${written}: ${outside}`;
  const real = realPlace(folder);
  const linked = repositoryRoot(real);
  if (linked !== undefined) return `the ${root} folder ${folder} leads through a link to ${real} inside the repository ${linked}: move it out of the repository, or ${outside}`;
  return undefined;
}

export function toolRootRefusal(env: Environment, home: string): string | undefined {
  const roots = xdgFolders(env, home);
  for (const steering of STEERING_ROOTS) {
    const value = env[steering.variable];
    if (value === undefined || !isAbsolute(value)) continue;
    const rootFolder = roots[steering.root];
    for (const parts of steering.folders) {
      const refusal = folderRefusal(steering, rootFolder, join(rootFolder, ...parts));
      if (refusal !== undefined) return refusal;
    }
  }
  return undefined;
}
