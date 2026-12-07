import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathInside } from '../actor-callbacks/input-paths.ts';
import { gitRead } from '../actor-callbacks/git-read.ts';

export type HookPlaceInput = { home: string; cwd: string };

const DISPATCHER = 'dispatch.sh';
const DISPATCHER_CHECKS = ['..', 'checks'];
const HOOKS_PATH = 'core.hooksPath';
const REPOSITORY_HOOKS = 'agents.repoHooks';
const CONFIG_FOLDER = '.config';

function real(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function linkedHooks(folder: string): string[] {
  try {
    return readdirSync(folder).flatMap((name) => {
      const target = real(join(folder, name));
      return target === undefined || target === join(folder, name) ? [] : [target];
    });
  } catch {
    return [];
  }
}

function hookFolderPlaces(folder: string): string[] {
  const realFolder = real(folder);
  if (realFolder === undefined) return [folder];
  const checks = existsSync(join(realFolder, DISPATCHER)) ? real(join(realFolder, ...DISPATCHER_CHECKS)) : undefined;
  return [folder, realFolder, ...(checks === undefined ? [] : [checks]), ...linkedHooks(realFolder)];
}

function configEnvironment(home: string): Record<string, string> {
  const ownHome = process.env.HOME === home ? process.env.XDG_CONFIG_HOME : undefined;
  return { HOME: home, XDG_CONFIG_HOME: ownHome ?? join(home, CONFIG_FOLDER) };
}

export function gitHookPlaces(input: HookPlaceInput): string[] {
  const env = configEnvironment(input.home);
  const read = (args: string[]) => gitRead(input.cwd, args, env) || undefined;
  const top = read(['rev-parse', '--show-toplevel']);
  const placedFolder = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (isAbsolute(value)) return value;
    return top === undefined ? undefined : join(top, value);
  };
  const folders = [
    read(['config', '--global', '--type=path', '--get', HOOKS_PATH]),
    top === undefined ? undefined : read(['config', '--local', '--type=path', '--get', HOOKS_PATH]),
    read(['config', '--type=path', '--get', REPOSITORY_HOOKS]),
  ]
    .map(placedFolder)
    .filter((folder): folder is string => folder !== undefined);
  const places = folders.flatMap(hookFolderPlaces).filter((place) => !pathInside(input.home, place));
  return [...new Set(places)];
}
