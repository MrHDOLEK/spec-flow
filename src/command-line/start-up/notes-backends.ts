import { homedir } from 'node:os';
import type { Language } from '../../core/process-engine/api/index.ts';
import type { NotesBackend, NotesBackendKind } from '../../processes/spec-flow/api/index.ts';

export const FOLDER_READ_TRIES = 2;
export const FOLDER_RETRY_MS = 100;

export type NotesSettings = { backend: NotesBackendKind; vault: string; folder?: string | undefined };

export type NotesConfiguration = { notes: NotesSettings; language: { knowledge: Language } };

export type NotesPlaces = {
  home: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  key(): Promise<string>;
  pluginUrl?: string;
  stale?(line: string): void;
};

async function notesSearchIndex() {
  return import('../../adapters/notes-search-index/index.ts');
}

type NotesIndex = InstanceType<Awaited<ReturnType<typeof notesSearchIndex>>['NotesIndex']>;

export type ConfiguredNotes = {
  backend: NotesBackend;
  settings: NotesSettings;
  vaultName: string;
  folder: string | undefined;
  index: NotesIndex | undefined;
};

function staleToError(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME || homedir();
}

export async function notesFrom(settings: NotesSettings, language: Language, places: NotesPlaces): Promise<ConfiguredNotes> {
  const vaultName = places.env.SPEC_VAULT || settings.vault;
  const { pluginConnection, vaultNameOf } = await import('../../adapters/notes-vault-plugin/index.ts');
  if (settings.backend === 'obsidian') {
    const connection = pluginConnection({ key: places.key, vaultName, ...(places.pluginUrl ? { url: places.pluginUrl } : {}) });
    return { backend: { kind: 'obsidian', run: connection.run }, settings, vaultName, folder: undefined, index: undefined };
  }
  const { notesFolderOf } = await import('../../adapters/settings-files/index.ts');
  const { NotesIndex, notesIndexFile } = await notesSearchIndex();
  const { folderBackend } = await import('../../adapters/notes-folder/index.ts');
  const { lockFolderOf } = await import('../../adapters/note-write-lock/index.ts');
  const folder = notesFolderOf(settings, places.home);
  const index = new NotesIndex({ file: notesIndexFile(places.home), root: folder, language, stale: places.stale ?? staleToError });
  const lock = { folder: lockFolderOf(places.env), vault: vaultNameOf(places.env) };
  const backend = folderBackend({ root: folder, lock, changes: index, search: index });
  return { backend, settings, vaultName, folder, index };
}

export function configuredNotesBackend(places: NotesPlaces, configuration: () => NotesConfiguration): NotesBackend {
  let loaded: NotesConfiguration | undefined;
  let backend: Promise<NotesBackend> | undefined;
  const settings = (): NotesConfiguration => {
    loaded ??= configuration();
    return loaded;
  };
  const built = (): Promise<NotesBackend> => {
    backend ??= notesFrom(settings().notes, settings().language.knowledge, places).then(
      (notes) => notes.backend,
      (error: unknown) => {
        backend = undefined;
        throw error;
      },
    );
    return backend;
  };
  return {
    get kind() {
      return settings().notes.backend;
    },
    run: async (command, params) => (await built()).run(command, params),
  };
}
