import type { AgentProfile } from '../../../core/process-engine/values/index.ts';
import {
  type ClaudeHomeFacts,
  type ConfiguredServer,
  localServerWithFileKeys,
  pluginHooksWithFileKeys,
  type SecretSourceKind,
  SETTINGS_WIDENING_KEYS,
  type SettingsFileFacts,
  wideningSettings,
} from '../values/index.ts';

function widening(settings: Readonly<Record<string, unknown>>, profile: AgentProfile): string | undefined {
  const key = SETTINGS_WIDENING_KEYS.find((name) => name in settings);
  if (key !== undefined) return key;
  const permissions = settings.permissions;
  if (typeof permissions === 'object' && permissions !== null && 'additionalDirectories' in permissions) return 'permissions.additionalDirectories';
  const plugins = settings.enabledPlugins;
  if (typeof plugins !== 'object' || plugins === null) return undefined;
  const turnedOn = Object.entries(plugins as Record<string, unknown>).find(([name, on]) => on === true && !profile.plugins.includes(name));
  return turnedOn === undefined ? undefined : `enabledPlugins.${turnedOn[0]}`;
}

export function repositorySettingsRefusal(input: { files: readonly SettingsFileFacts[]; profile: AgentProfile }): string | undefined {
  for (const file of input.files) {
    if ('unreadable' in file) return file.unreadable;
    const key = widening(file.settings, input.profile);
    if (key !== undefined) return wideningSettings(file.file, key);
  }
  return undefined;
}

function localServer(server: ConfiguredServer): boolean {
  return server.type === undefined || server.type === 'stdio';
}

export function fileSourceRefusal(input: {
  profile: AgentProfile;
  secretSource: SecretSourceKind;
  servers: Readonly<Record<string, ConfiguredServer>>;
  claudeHome: ClaudeHomeFacts;
}): string | undefined {
  if (input.secretSource !== 'file') return undefined;
  const server = input.profile.toolServers.find((name) => {
    const config = input.servers[name];
    return config !== undefined && localServer(config);
  });
  if (server !== undefined) return localServerWithFileKeys(server);
  const plugin = input.profile.plugins.find((name) => input.claudeHome.plugins.some((installed) => installed.name === name && installed.hooks));
  return plugin === undefined ? undefined : pluginHooksWithFileKeys(plugin);
}
