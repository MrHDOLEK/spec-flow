import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudeHomeFacts } from '../../processes/spec-flow/values/index.ts';

type InstalledPlugins = { plugins?: Record<string, { installPath?: unknown }[]> };

function json(file: string): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

function homeSettings(claudeHome: string): Record<string, unknown> {
  const settings = json(join(claudeHome, 'settings.json'));
  return typeof settings === 'object' && settings !== null ? (settings as Record<string, unknown>) : {};
}

function pluginFolders(claudeHome: string): Map<string, string> {
  const installed = json(join(claudeHome, 'plugins', 'installed_plugins.json')) as InstalledPlugins | undefined;
  const folders = new Map<string, string>();
  for (const [name, entries] of Object.entries(installed?.plugins ?? {})) {
    const path = entries.find((entry) => typeof entry.installPath === 'string')?.installPath;
    if (typeof path === 'string' && existsSync(path)) folders.set(name, path);
  }
  return folders;
}

function pluginHasHooks(folder: string): boolean {
  if (existsSync(join(folder, 'hooks', 'hooks.json'))) return true;
  const manifest = json(join(folder, '.claude-plugin', 'plugin.json'));
  return typeof manifest === 'object' && manifest !== null && 'hooks' in manifest;
}

export function claudeHomeFacts(claudeHome: string, plugins: readonly string[]): ClaudeHomeFacts {
  const folders = pluginFolders(claudeHome);
  return {
    settings: homeSettings(claudeHome),
    plugins: plugins.flatMap((name) => {
      const folder = folders.get(name);
      return folder === undefined ? [] : [{ name, hooks: pluginHasHooks(folder) }];
    }),
  };
}
