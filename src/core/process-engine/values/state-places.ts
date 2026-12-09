import { dirname, join } from 'node:path';

export type StatePlaces = {
  readonly folder: string;
  readonly store: string;
  readonly storeUrl: string;
  readonly observability: string;
};

export type StateNames = { readonly folder: string; readonly store: string };

const STATE_PARENTS = ['.local', 'state'] as const;
const OBSERVABILITY_FILE = 'observability.duckdb';
const LOCK_FOLDER = 'locks';
const LOCK_SUFFIX = '.lock';
const FILE_URL_PREFIX = 'file:';

export function statePlaces(home: string, names: StateNames): StatePlaces {
  const folder = join(home, ...STATE_PARENTS, names.folder);
  const store = join(folder, names.store);
  return { folder, store, storeUrl: `${FILE_URL_PREFIX}${store}`, observability: join(folder, OBSERVABILITY_FILE) };
}

export function lockPathOf(folder: string, key: string): string {
  return join(folder, LOCK_FOLDER, `${key}${LOCK_SUFFIX}`);
}

export function observabilityFileBeside(url: string): string | undefined {
  if (!url.startsWith(FILE_URL_PREFIX)) return undefined;
  return join(dirname(url.slice(FILE_URL_PREFIX.length)), OBSERVABILITY_FILE);
}
