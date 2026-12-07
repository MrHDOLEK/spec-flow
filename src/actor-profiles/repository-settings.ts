import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { ActorProfile } from '../core/process-engine/values/index.ts';
import { pluginFolders, pluginHasHooks } from './claude-home.ts';

export type SecretSourceKind = '1password' | 'file';

const SETTINGS_FILES = ['settings.json', 'settings.local.json'];
const WIDENING_KEYS = ['env', 'apiKeyHelper', 'additionalDirectories', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'statusLine'];
const NARROW_ONLY = 'repository settings may only narrow';

function settingsFiles(folders: readonly string[]): string[] {
  return [...new Set(folders)].flatMap((folder) => SETTINGS_FILES.map((name) => join(folder, '.claude', name))).filter((file) => existsSync(file));
}

function readSettings(file: string): Record<string, unknown> | string {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : `${file}: not a JSON object`;
  } catch {
    return `${file}: not JSON`;
  }
}

function widening(settings: Record<string, unknown>, profile: ActorProfile): string | undefined {
  const key = WIDENING_KEYS.find((name) => name in settings);
  if (key !== undefined) return key;
  const permissions = settings.permissions;
  if (typeof permissions === 'object' && permissions !== null && 'additionalDirectories' in permissions) return 'permissions.additionalDirectories';
  const plugins = settings.enabledPlugins;
  if (typeof plugins !== 'object' || plugins === null) return undefined;
  const turnedOn = Object.entries(plugins as Record<string, unknown>).find(([name, on]) => on === true && !profile.plugins.includes(name));
  return turnedOn === undefined ? undefined : `enabledPlugins.${turnedOn[0]}`;
}

export function repositorySettingsRefusal(input: { folders: readonly string[]; profile: ActorProfile }): string | undefined {
  for (const file of settingsFiles(input.folders)) {
    const settings = readSettings(file);
    if (typeof settings === 'string') return settings;
    const key = widening(settings, input.profile);
    if (key !== undefined) return `${file} ${key}: ${NARROW_ONLY}`;
  }
  return undefined;
}

function localServer(config: McpServerConfig): boolean {
  const type = (config as { type?: unknown }).type;
  return type === undefined || type === 'stdio';
}

export function fileSourceRefusal(input: {
  profile: ActorProfile;
  secretSource: SecretSourceKind;
  servers: Readonly<Record<string, McpServerConfig>>;
  claudeHome: string;
}): string | undefined {
  if (input.secretSource !== 'file') return undefined;
  const server = input.profile.mcpServers.find((name) => {
    const config = input.servers[name];
    return config !== undefined && localServer(config);
  });
  if (server !== undefined) return `the MCP server ${server} runs as a local process, and the key source is file`;
  const folders = pluginFolders(input.claudeHome);
  const plugin = input.profile.plugins.find((name) => {
    const folder = folders.get(name);
    return folder !== undefined && pluginHasHooks(folder);
  });
  return plugin === undefined ? undefined : `the plugin ${plugin} ships hooks, and the key source is file`;
}
