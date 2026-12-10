import type { SettingsPlace } from './user-settings.root.ts';

export async function accountHomes(place: SettingsPlace) {
  const { claudeHomeOf, loadConfiguration } = await import('#adapters/settings-files');
  const { accountHome, accountNames, addAccountHome, claudeAccounts, removeAccountHome } = await import('#adapters/agent-accounts');
  type AccountSettings = Parameters<typeof accountNames>[0];
  const { configuration } = loadConfiguration({ home: place.home, cwd: place.cwd, env: place.env });
  const places = { home: place.home, defaultHome: claudeHomeOf(configuration, place.home) };
  return {
    names: (settings: AccountSettings) => accountNames(settings),
    chosen: (settings: AccountSettings, name: string) => claudeAccounts(settings, places)(name),
    add: (name: string) => addAccountHome(name, places),
    remove: (settings: AccountSettings, name: string) => removeAccountHome({ name, home: accountHome(name, settings, places) }),
  };
}

export type AccountHomes = Awaited<ReturnType<typeof accountHomes>>;
