import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { folderBackend } from './folder-vault.ts';
import type { DocumentCommand, DocumentCommands, DocumentParams } from '../../core/process-engine/io/index.ts';
import { withoutTrailingNewlines } from '../note-write-lock/index.ts';

export const FOLDER_VAULT_SWITCHES = {
  emptyReads: '.empty',
  readError: '.read-error',
  dropCreate: '.drop-create',
  searchSilent: '.search-silent',
  searchError: '.search-error',
  controlFindsNothing: '.control-finds-nothing',
  filesSilent: '.files-silent',
  filesError: '.files-error',
} as const;

export function folderVault(root: string): DocumentCommands {
  const backend = folderBackend({ root, lock: { folder: join(root, '.locks'), vault: 'Manager', waitMs: 5 } });
  const switchText = (name: string): string | undefined =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : undefined;
  const on = (name: string): boolean => switchText(name) !== undefined;
  const faults: Partial<Record<DocumentCommand, (params: DocumentParams) => string | undefined>> = {
    read: () => {
      const empty = Number(switchText(FOLDER_VAULT_SWITCHES.emptyReads)?.trim() || '0');
      if (empty > 0) {
        setEmptyReads(root, empty - 1);
        return '';
      }
      return on(FOLDER_VAULT_SWITCHES.readError) ? 'Error: the vault is busy' : undefined;
    },
    create: (params) => {
      const dropped = switchText(FOLDER_VAULT_SWITCHES.dropCreate);
      const path = String(params.path ?? '');
      return dropped !== undefined && path.includes(withoutTrailingNewlines(dropped)) ? `Created: ${path}` : undefined;
    },
    search: (params) => {
      if (on(FOLDER_VAULT_SWITCHES.searchSilent)) return '';
      if (on(FOLDER_VAULT_SWITCHES.searchError)) return 'Error: Missing required parameter: query';
      return params.query === 'file:md' && on(FOLDER_VAULT_SWITCHES.controlFindsNothing) ? 'No matches found.' : undefined;
    },
    files: () => {
      if (on(FOLDER_VAULT_SWITCHES.filesSilent)) return '';
      return on(FOLDER_VAULT_SWITCHES.filesError) ? 'Error: the vault is busy' : undefined;
    },
  };
  const obsidianRename = async (params: DocumentParams, answer: string): Promise<string> => {
    if (!answer.endsWith('already exists.')) return answer;
    return backend.run('create', { ...params, path: String(params.path).replace(/\.md$/, ' 1.md') });
  };
  return {
    run: async (command, params) => {
      const answer = faults[command]?.(params) ?? (await backend.run(command, params));
      return command === 'create' ? obsidianRename(params, answer) : answer;
    },
  };
}

export function setEmptyReads(root: string, count: number): void {
  writeFileSync(join(root, FOLDER_VAULT_SWITCHES.emptyReads), `${count}\n`);
}

export function emptyReadsLeft(root: string): string {
  return readFileSync(join(root, FOLDER_VAULT_SWITCHES.emptyReads), 'utf8').trim();
}
