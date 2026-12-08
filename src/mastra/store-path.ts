import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { StatePlaces } from '../core/process-engine/values/index.ts';

export const OWNER_ONLY_FOLDER = 0o700;

export function stateFolder(home: string = homedir()): string {
  return join(home, '.local', 'state', 'spec-run');
}

export function storePath(home: string = homedir()): string {
  return join(stateFolder(home), 'spec-run.db');
}

export function observabilityPath(home: string = homedir()): string {
  return join(stateFolder(home), 'observability.duckdb');
}

export function storeUrl(home: string = homedir()): string {
  return `file:${storePath(home)}`;
}

export function statePlaces(home: string = homedir()): StatePlaces {
  return { folder: stateFolder(home), store: storePath(home), storeUrl: storeUrl(home), observability: observabilityPath(home) };
}

const FILE_URL_PREFIX = 'file:';

export function observabilityFileBeside(url: string): string | undefined {
  if (!url.startsWith(FILE_URL_PREFIX)) return undefined;
  return join(dirname(url.slice(FILE_URL_PREFIX.length)), basename(observabilityPath()));
}

export function prepareStateFolder(home: string = homedir()): string {
  const folder = stateFolder(home);
  mkdirSync(folder, { recursive: true, mode: OWNER_ONLY_FOLDER });
  chmodSync(folder, OWNER_ONLY_FOLDER);
  return folder;
}
