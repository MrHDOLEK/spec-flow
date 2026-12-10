import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';

export type SettingsPlace = { readonly home: string; readonly cwd: string; readonly env: Environment };

type LoadChoices = { readonly userText?: string; readonly withoutRepository?: boolean; readonly withoutEnvironment?: boolean };

export async function userSettings(place: SettingsPlace) {
  const { ConfigurationError, NotesSettingsError, editUserFile, loadConfiguration, setUserValue, userFile } = await import('#adapters/settings-files');
  const places = { home: place.home, cwd: place.cwd, env: place.env };
  const file = userFile(xdgFolders(place.env, place.home).configuration);
  return {
    file,
    loaded: (choices: LoadChoices = {}) => loadConfiguration(places, choices),
    setValue: (path: string, value: string) => setUserValue(places, file, path, value),
    edit: (change: (copy: string) => void) => editUserFile(places, file, change),
    refusal: (message: string): Error => new ConfigurationError(message),
    refused: (error: unknown): error is Error => error instanceof ConfigurationError,
    notesRefusal: (message: string): Error => new NotesSettingsError(message),
    notesRefused: (error: unknown): error is Error => error instanceof NotesSettingsError,
  };
}

export type UserSettings = Awaited<ReturnType<typeof userSettings>>;
