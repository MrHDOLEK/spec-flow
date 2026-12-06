import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { VaultCommand, VaultCommands, VaultParams } from '../flow-contracts/notes-backend.ts';
import { withoutTrailingNewlines } from './vault-commands.ts';

export class VaultFailure extends Error {}

export const READ_TRIES = 5;
export const READ_RETRY_MS = 1500;

export type GuardedVault = {
  folderOnDisk: string | undefined;
  run(command: VaultCommand, params: VaultParams): Promise<string>;
  read(path: string, marker: RegExp): Promise<string>;
  write(path: string, content: string, marker: RegExp): Promise<void>;
};

export type GuardedVaultOptions = {
  commands: VaultCommands;
  folderOnDisk?: string | undefined;
  readTries?: number;
  retryMs?: number;
};

function holds(content: string, marker: RegExp): boolean {
  return new RegExp(marker.source, marker.flags.includes('m') ? marker.flags : `${marker.flags}m`).test(content);
}

export function guardedVault(options: GuardedVaultOptions): GuardedVault {
  const tries = options.readTries ?? READ_TRIES;
  const retryMs = options.retryMs ?? READ_RETRY_MS;

  const vault: GuardedVault = {
    folderOnDisk: options.folderOnDisk,

    async run(command, params) {
      return withoutTrailingNewlines(await options.commands.run(command, params));
    },

    async read(path, marker) {
      if (!path) throw new VaultFailure('vault read of an empty path refused');
      for (let attempt = 1; ; attempt += 1) {
        const content = await vault.run('read', { path });
        if (holds(content, marker)) return content;
        if (attempt >= tries) {
          const onDisk = vault.folderOnDisk ? join(vault.folderOnDisk, path) : '';
          if (onDisk && existsSync(onDisk)) {
            const fromDisk = withoutTrailingNewlines(readFileSync(onDisk, 'utf8'));
            if (holds(fromDisk, marker)) return fromDisk;
          }
          throw new VaultFailure(`vault read of ${path} lacks '${marker.source}' after ${attempt} tries`);
        }
        await sleep(retryMs);
      }
    },

    async write(path, content, marker) {
      const body = withoutTrailingNewlines(content);
      if (!body || !holds(body, marker)) {
        throw new VaultFailure(`new content for ${path} lacks '${marker.source}': nothing written`);
      }
      await vault.run('create', { path, content: body, overwrite: true });
      await vault.read(path, marker);
    },
  };
  return vault;
}

export function notFound(answer: string): boolean {
  return /^Error: .*not found/m.test(answer);
}
