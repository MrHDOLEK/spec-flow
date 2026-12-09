import { join } from 'node:path';
import type { SettingsPlace } from './user-settings.root.ts';

export async function accountHomes(place: SettingsPlace) {
  const { CLAUDE_HOME_NAME } = await import('../../adapters/coding-agent/index.ts');
  const { accountHome, accountNames, addAccountHome, CLAUDE_FOLDER, claudeAccounts, removeAccountHome } = await import('../../adapters/agent-accounts/index.ts');
  type AccountSettings = Parameters<typeof accountNames>[0];
  const places = { home: place.home, defaultHome: place.env[CLAUDE_HOME_NAME] || join(place.home, CLAUDE_FOLDER) };
  return {
    names: (settings: AccountSettings) => accountNames(settings),
    chosen: (settings: AccountSettings, name: string) => claudeAccounts(settings, places)(name),
    add: (name: string) => addAccountHome(name, places),
    remove: (settings: AccountSettings, name: string) => removeAccountHome({ name, home: accountHome(name, settings, places) }),
  };
}

export type AccountHomes = Awaited<ReturnType<typeof accountHomes>>;
