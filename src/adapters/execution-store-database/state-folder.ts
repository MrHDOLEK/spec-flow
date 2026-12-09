import { chmodSync, mkdirSync } from 'node:fs';

const OWNER_ONLY_FOLDER = 0o700;

export function preparedStateFolder(folder: string): string {
  mkdirSync(folder, { recursive: true, mode: OWNER_ONLY_FOLDER });
  chmodSync(folder, OWNER_ONLY_FOLDER);
  return folder;
}
