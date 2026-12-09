import { type ConfiguredNotes, notesFrom } from './notes-backends.ts';
import type { SettingsPlace, UserSettings } from './user-settings.root.ts';

export async function vaultNotes(place: SettingsPlace, settings: UserSettings, stale: (line: string) => void): Promise<ConfiguredNotes> {
  const { lazySecretSource, vaultKeyReader } = await import('../../adapters/secret-store/index.ts');
  const { configuration } = settings.loaded();
  return notesFrom(configuration.notes, configuration.language.knowledge, {
    home: place.home,
    cwd: place.cwd,
    env: place.env,
    key: vaultKeyReader(lazySecretSource({ env: place.env, home: place.home, kind: () => configuration.secrets.source })),
    stale,
  });
}
