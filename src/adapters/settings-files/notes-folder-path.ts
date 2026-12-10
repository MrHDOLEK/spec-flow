import { resolve } from 'node:path';
import type { RunConfiguration } from './configuration-schema.ts';

type NotesSettings = RunConfiguration['notes'];

export class NotesSettingsError extends Error {}

export function notesFolderOf(settings: NotesSettings, home: string): string {
  const folder = settings.folder;
  if (!folder) throw new NotesSettingsError(`notes.backend is ${settings.backend}, but notes.folder is not set: spec-run config set notes.folder <path>`);
  if (folder === '~') return resolve(home);
  if (folder.startsWith('~/')) return resolve(home, folder.slice(2));
  return resolve(home, folder);
}
