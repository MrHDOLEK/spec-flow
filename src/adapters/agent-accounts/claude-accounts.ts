import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { type ClaudeAccount, DEFAULT_ACCOUNT } from '../../machine-upkeep/agent-accounts/agent-accounts.port.ts';

export const ACCOUNT_MARKER = '.spec-run-account';
export const ACCOUNT_HOME_PREFIX = '.claude-account-';
export const CLAUDE_FOLDER = '.claude';

const ACCOUNT_NAME = /^[a-z][a-z0-9-]*$/;
const ACCOUNT_STATE_FILE = '.claude.json';
const ACCOUNT_SETTINGS_FILES = ['settings.json', 'settings.local.json'];
const LINKED_ENTRIES = ['settings.json', 'CLAUDE.md', 'RTK.md', 'plugins', 'skills', 'commands', 'agents', 'hooks', 'tools'];

export type AccountSettings = Readonly<Record<string, { home?: string | undefined }>>;

export type AccountPlaces = { home: string; defaultHome: string };

export type AccountChoice = ClaudeAccount | { refused: string };

export type ClaudeAccounts = (name: string) => AccountChoice;

function placed(path: string, home: string): string {
  return path === '~' || path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

function inside(folder: string, path: string): boolean {
  const rest = relative(folder, path);
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest));
}

export function accountHome(name: string, settings: AccountSettings, places: AccountPlaces): string {
  const chosen = settings[name]?.home;
  if (chosen) return placed(chosen, places.home);
  return name === DEFAULT_ACCOUNT ? places.defaultHome : join(places.home, `${ACCOUNT_HOME_PREFIX}${name}`);
}

export function claudeAccounts(settings: AccountSettings, places: AccountPlaces): ClaudeAccounts {
  return (name) => {
    if (name !== DEFAULT_ACCOUNT && settings[name] === undefined) return { refused: `the profile names the account ${name}, which accounts does not list` };
    return { name, home: accountHome(name, settings, places) };
  };
}

function linkTarget(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? realpathSync(path) : undefined;
  } catch {
    return undefined;
  }
}

export function accountSecretFiles(home: string): string[] {
  const settings = ACCOUNT_SETTINGS_FILES.map((name) => join(home, name));
  const targets = settings.map(linkTarget).filter((target): target is string => target !== undefined);
  return [join(home, ACCOUNT_STATE_FILE), ...settings, ...targets];
}

export type LaunchAccounts = {
  choose(name: string): AccountChoice;
  deniedReads(account: ClaudeAccount): string[];
  configFolder(account: ClaudeAccount | undefined): string | undefined;
};

function onlyDefault(places: AccountPlaces): ClaudeAccounts {
  return (name) => (name === DEFAULT_ACCOUNT ? { name, home: places.defaultHome } : { refused: `the profile names the account ${name}, and the run knows only ${DEFAULT_ACCOUNT}` });
}

export function launchAccounts(accounts: ClaudeAccounts | undefined, places: AccountPlaces): LaunchAccounts {
  const choose = accounts ?? onlyDefault(places);
  return {
    choose,
    deniedReads: (account) => accountSecretFiles(account.home),
    configFolder: (account) => {
      const home = account?.home ?? places.defaultHome;
      return home === join(places.home, CLAUDE_FOLDER) ? undefined : home;
    },
  };
}

export function accountNames(settings: AccountSettings): string[] {
  return [DEFAULT_ACCOUNT, ...Object.keys(settings).filter((name) => name !== DEFAULT_ACCOUNT).sort()];
}

function addRefusal(name: string, home: string, places: AccountPlaces): string | undefined {
  if (name === DEFAULT_ACCOUNT) return 'default is the home the run starts with; add another name';
  if (!ACCOUNT_NAME.test(name)) return `${name}: lower-case letters, digits and dashes, starting with a letter`;
  if (inside(join(places.home, CLAUDE_FOLDER), home)) return `${home} lies inside ~/.claude, which the run never writes`;
  if (existsSync(home)) return `${home} exists already`;
  return undefined;
}

export function addAccountHome(name: string, places: AccountPlaces): ClaudeAccount | { refused: string } {
  const home = accountHome(name, {}, places);
  const refused = addRefusal(name, home, places);
  if (refused !== undefined) return { refused };
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, ACCOUNT_MARKER), `${name}\n`, { mode: 0o600 });
  for (const entry of LINKED_ENTRIES) {
    const source = join(places.defaultHome, entry);
    if (existsSync(source)) symlinkSync(source, join(home, entry));
  }
  return { name, home };
}

export function removeAccountHome(account: ClaudeAccount): string | undefined {
  if (account.name === DEFAULT_ACCOUNT) return 'default is the home the run starts with; it is never removed';
  if (!existsSync(account.home)) return undefined;
  if (!existsSync(join(account.home, ACCOUNT_MARKER))) return `${account.home} holds no ${ACCOUNT_MARKER}, so spec-run did not make it and leaves it`;
  rmSync(account.home, { recursive: true, force: true });
  return undefined;
}
