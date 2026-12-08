import { join } from 'node:path';

export const BOARD = 'Boards/Pipeline.md';

export type BoardLockSettings = {
  path: string;
  tries: number;
  waitMs: number;
  staleMinutes: number;
};

export function boardLockPath(lockFolder: string, vaultName: string): string {
  return join(lockFolder, `board-${vaultName}.lock`);
}
