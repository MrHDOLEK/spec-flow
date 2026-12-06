import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type HomeSettings = Record<string, unknown>;

type InstalledPlugins = { plugins?: Record<string, { installPath?: unknown }[]> };

function json(file: string): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

export function homeSettings(claudeHome: string): HomeSettings {
  const settings = json(join(claudeHome, 'settings.json'));
  return typeof settings === 'object' && settings !== null ? (settings as HomeSettings) : {};
}

export function enabledHomePlugins(claudeHome: string): string[] {
  const enabled = homeSettings(claudeHome).enabledPlugins;
  if (typeof enabled !== 'object' || enabled === null) return [];
  return Object.entries(enabled as Record<string, unknown>).flatMap(([name, on]) => (on === true ? [name] : []));
}

export function pluginFolders(claudeHome: string): Map<string, string> {
  const installed = json(join(claudeHome, 'plugins', 'installed_plugins.json')) as InstalledPlugins | undefined;
  const folders = new Map<string, string>();
  for (const [name, entries] of Object.entries(installed?.plugins ?? {})) {
    const path = entries.find((entry) => typeof entry.installPath === 'string')?.installPath;
    if (typeof path === 'string' && existsSync(path)) folders.set(name, path);
  }
  return folders;
}

export function pluginHasHooks(folder: string): boolean {
  if (existsSync(join(folder, 'hooks', 'hooks.json'))) return true;
  const manifest = json(join(folder, '.claude-plugin', 'plugin.json'));
  return typeof manifest === 'object' && manifest !== null && 'hooks' in manifest;
}
