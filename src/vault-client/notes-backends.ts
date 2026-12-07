import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type { NotesBackend, NotesBackendKind } from '../core/process-engine/io/index.ts';
import type { Language } from '../core/process-engine/values/index.ts';
import { NotesIndex, notesIndexFile } from '../notes-index/notes-index.ts';
import type { RunConfiguration } from '../run-configuration/configuration-schema.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { folderBackend } from './folder-vault.ts';
import { READ_TRIES } from './guarded-vault.ts';
import { lockFolderOf } from './note-lock.ts';
import { pluginConnection } from './plugin-connection.ts';
import { vaultNameOf } from './vault-name.ts';

export const FOLDER_READ_TRIES = 2;
export const FOLDER_RETRY_MS = 100;

export type NotesSettings = RunConfiguration['notes'];

export type NotesPlaces = {
  home: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  key(): Promise<string>;
  pluginUrl?: string;
  stale?(line: string): void;
};

export type ConfiguredNotes = {
  backend: NotesBackend;
  settings: NotesSettings;
  vaultName: string;
  folder: string | undefined;
  index: NotesIndex | undefined;
};

export class NotesSettingsError extends Error {}

export function readTriesOf(kind: NotesBackendKind): number {
  return kind === 'folder' ? FOLDER_READ_TRIES : READ_TRIES;
}

export function notesFolderOf(settings: NotesSettings, home: string): string {
  const folder = settings.folder;
  if (!folder) throw new NotesSettingsError('notes.backend is folder, but notes.folder is not set: spec-run config set notes.folder <path>');
  if (folder === '~') return resolve(home);
  if (folder.startsWith('~/')) return resolve(home, folder.slice(2));
  return resolve(home, folder);
}

function staleToError(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function notesFrom(settings: NotesSettings, language: Language, places: NotesPlaces): ConfiguredNotes {
  const vaultName = places.env.SPEC_VAULT || settings.vault;
  if (settings.backend === 'obsidian') {
    const connection = pluginConnection({ key: places.key, vaultName, ...(places.pluginUrl ? { url: places.pluginUrl } : {}) });
    return { backend: { kind: 'obsidian', run: connection.run }, settings, vaultName, folder: undefined, index: undefined };
  }
  const folder = notesFolderOf(settings, places.home);
  const index = new NotesIndex({ file: notesIndexFile(places.home), root: folder, language, stale: places.stale ?? staleToError });
  const lock = { folder: lockFolderOf(places.env), vault: vaultNameOf(places.env) };
  const backend = folderBackend({ root: folder, lock, changes: index, search: index });
  return { backend, settings, vaultName, folder, index };
}

export function configuredNotes(places: NotesPlaces): ConfiguredNotes {
  const { configuration } = loadConfiguration({ home: places.home, cwd: places.cwd, env: places.env });
  return notesFrom(configuration.notes, configuration.language.knowledge, places);
}

export function lazyNotesBackend(load: () => NotesBackend): NotesBackend {
  let loaded: NotesBackend | undefined;
  const backend = (): NotesBackend => {
    loaded ??= load();
    return loaded;
  };
  return {
    get kind() {
      return backend().kind;
    },
    run: (command, params) => backend().run(command, params),
  };
}

export function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME || homedir();
}
