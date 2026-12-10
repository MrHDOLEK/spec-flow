import type { RunConfiguration } from './configuration-schema.ts';
import { homePlace } from './home-place.ts';

type NotesSettings = RunConfiguration['notes'];

export class NotesSettingsError extends Error {}

export function notesFolderOf(settings: NotesSettings, home: string): string {
  const folder = settings.folder;
  if (!folder) throw new NotesSettingsError(`notes.backend is ${settings.backend}, but notes.folder is not set: spec-run config set notes.folder <path>`);
  return homePlace(folder, home);
}
