import { isAbsolute, join } from 'node:path';

export type XdgFolders = { readonly configuration: string; readonly state: string; readonly cache: string; readonly data: string };

type FolderVariables = Readonly<Record<string, string | undefined>>;

export function xdgFolders(env: FolderVariables, home: string): XdgFolders {
  return {
    configuration: rootOf(env.XDG_CONFIG_HOME, join(home, '.config')),
    state: rootOf(env.XDG_STATE_HOME, join(home, '.local', 'state')),
    cache: rootOf(env.XDG_CACHE_HOME, join(home, '.cache')),
    data: rootOf(env.XDG_DATA_HOME, join(home, '.local', 'share')),
  };
}

function rootOf(value: string | undefined, fallback: string): string {
  return value !== undefined && isAbsolute(value) ? value : fallback;
}
