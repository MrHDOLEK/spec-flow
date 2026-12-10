import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';
import { repositoryRoot } from './run-configuration.ts';

const STEERING_ROOTS = [
  { variable: 'XDG_CONFIG_HOME', root: 'configuration' },
  { variable: 'XDG_DATA_HOME', root: 'data' },
] as const;

export function toolRootRefusal(env: Environment, home: string): string | undefined {
  const roots = xdgFolders(env, home);
  for (const { variable, root } of STEERING_ROOTS) {
    if (!env[variable]) continue;
    const folder = roots[root];
    const repository = repositoryRoot(folder);
    if (repository !== undefined) return `${variable} puts the ${root} root ${folder} inside the repository ${repository}: point ${variable} outside every repository and worktree`;
  }
  return undefined;
}
