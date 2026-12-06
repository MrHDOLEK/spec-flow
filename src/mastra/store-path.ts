import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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

export function prepareStateFolder(home: string = homedir()): string {
  const folder = stateFolder(home);
  mkdirSync(folder, { recursive: true, mode: OWNER_ONLY_FOLDER });
  chmodSync(folder, OWNER_ONLY_FOLDER);
  return folder;
}
