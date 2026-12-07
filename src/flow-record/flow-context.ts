import { join } from 'node:path';
import { type GuardedVault, guardedVault } from '../vault-client/guarded-vault.ts';
import type { VaultCommands } from '../core/process-engine/io/index.ts';
import { lockFolderOf } from '../vault-client/note-lock.ts';
import { vaultNameOf } from '../vault-client/vault-name.ts';
import { type TextClock, systemTextClock } from '../lib/clock/index.ts';
import { type RepoPlace, repoPlace } from './repo-place.ts';

export const BOARD = 'Boards/Pipeline.md';
export { DEFAULT_VAULT_NAME } from '../vault-client/vault-name.ts';

export type BoardLockSettings = {
  path: string;
  tries: number;
  waitMs: number;
  staleMinutes: number;
};

export type FlowContext = {
  vault: GuardedVault;
  vaultName: string;
  place: RepoPlace;
  clock: TextClock;
  boardLock: BoardLockSettings;
};

export function boardLockPath(lockFolder: string, vaultName: string): string {
  return join(lockFolder, `board-${vaultName}.lock`);
}

export type FlowContextOptions = {
  commands: VaultCommands;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  clock?: TextClock;
  retryMs?: number;
  lockWaitMs?: number;
};

export function flowContext(options: FlowContextOptions): FlowContext {
  const env = options.env ?? process.env;
  const vaultName = vaultNameOf(env);
  const lockFolder = lockFolderOf(env);
  return {
    vault: guardedVault({
      commands: options.commands,
      folderOnDisk: env.SPEC_VAULT_DIR || undefined,
      ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
    }),
    vaultName,
    place: repoPlace(options.cwd ?? process.cwd(), env.SPEC_FLOW_ROOT),
    clock: options.clock ?? systemTextClock,
    boardLock: {
      path: boardLockPath(lockFolder, vaultName),
      tries: 240,
      waitMs: options.lockWaitMs ?? 500,
      staleMinutes: 5,
    },
  };
}
