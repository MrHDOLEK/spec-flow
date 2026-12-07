import type { McpServerConfig, Options, SettingSource } from '@anthropic-ai/claude-agent-sdk';
import { META_TOOLS } from '../actor-callbacks/call-decision.ts';
import { pathInside } from '../actor-callbacks/input-paths.ts';
import type { ActorProfile } from '../flow-contracts/actor-profile.ts';
import { FLOW_SERVER_NAME } from '../flow-contracts/actor-server.ts';
import { BROWSER_SERVER_NAME } from '../flow-contracts/browser-server.ts';
import { boundaryRefusal, type PermissionMode } from '../flow-contracts/permission-modes.ts';
import { enabledHomePlugins, type HomeSettings, homeSettings, pluginFolders } from './claude-home.ts';
import { profileSandbox } from './profile-sandbox.ts';
import { sandboxReachRefusal } from './sandbox-reach.ts';

export type ProfileLaunch = {
  profile: ActorProfile;
  home: string;
  claudeHome: string;
  policyPaths: readonly string[];
  secretPaths: readonly string[];
  flowServer: McpServerConfig;
  browserServer?: McpServerConfig | undefined;
  servers: Readonly<Record<string, McpServerConfig>>;
  sshAgentSocket?: string | undefined;
  permissionMode?: PermissionMode | undefined;
  uid?: number | undefined;
};

export type ModeOptions = Pick<Options, 'permissionMode' | 'allowDangerouslySkipPermissions'>;

const SDK_MODES: Record<PermissionMode, ModeOptions> = {
  ask: { permissionMode: 'default' },
  auto: { permissionMode: 'auto' },
  boundary: { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true },
};

export function modeOptions(mode: PermissionMode): ModeOptions {
  return SDK_MODES[mode];
}

export type ProfileOptions = Pick<
  Options,
  | 'tools'
  | 'disallowedTools'
  | 'permissionMode'
  | 'allowDangerouslySkipPermissions'
  | 'settingSources'
  | 'settings'
  | 'managedSettings'
  | 'strictMcpConfig'
  | 'mcpServers'
  | 'plugins'
  | 'skills'
  | 'sandbox'
  | 'additionalDirectories'
  | 'systemPrompt'
>;

export type ProfileOutcome = { options: ProfileOptions } | { refused: string };

const ALL_SOURCES: SettingSource[] = ['user', 'project', 'local'];

const ANY_DEPTH = '**';

function absoluteRule(path: string): string {
  return `/${path}`;
}

export function pathDenies(secretPaths: readonly string[], policyPaths: readonly string[]): string[] {
  const forms = (path: string) => [absoluteRule(path), `${absoluteRule(path)}/${ANY_DEPTH}`];
  return [
    ...secretPaths.flatMap((path) => forms(path).flatMap((form) => [`Read(${form})`, `Edit(${form})`, `Write(${form})`])),
    ...policyPaths.flatMap((path) => forms(path).flatMap((form) => [`Edit(${form})`, `Write(${form})`])),
  ];
}

function servers(launch: ProfileLaunch): Record<string, McpServerConfig> | string {
  const chosen: Record<string, McpServerConfig> = {};
  for (const name of launch.profile.mcpServers) {
    const inProcess: Record<string, McpServerConfig | undefined> = { [FLOW_SERVER_NAME]: launch.flowServer, [BROWSER_SERVER_NAME]: launch.browserServer };
    const config = name in inProcess ? inProcess[name] : launch.servers[name];
    if (config === undefined) return `the profile names the MCP server ${name}, and the run has no configuration for it`;
    chosen[name] = config;
  }
  return chosen;
}

function pluginChoice(launch: ProfileLaunch): { settings: HomeSettings } | string {
  const folders = pluginFolders(launch.claudeHome);
  const missing = launch.profile.plugins.filter((name) => !folders.has(name));
  if (missing.length > 0) return `the profile names the plugin ${missing.join(', ')}, which ${launch.claudeHome} does not hold`;
  const listed = new Set(launch.profile.plugins);
  const enabledPlugins = Object.fromEntries([
    ...enabledHomePlugins(launch.claudeHome).filter((name) => !listed.has(name)).map((name) => [name, false] as const),
    ...launch.profile.plugins.map((name) => [name, true] as const),
  ]);
  return { settings: { disableAllHooks: true, enabledPlugins } };
}

function readSecretRefusal(launch: ProfileLaunch): string | undefined {
  for (const place of launch.profile.sandbox.read) {
    const secret = launch.secretPaths.find((path) => pathInside(path, place));
    if (secret !== undefined) return `the profile reads ${place}, which holds the secret path ${secret}`;
  }
  return undefined;
}

export function profileOptions(launch: ProfileLaunch): ProfileOutcome {
  const { profile } = launch;
  const mode = launch.permissionMode ?? 'ask';
  const asRoot = boundaryRefusal(mode, launch.uid);
  if (asRoot !== undefined) return { refused: asRoot };
  const readsSecret = readSecretRefusal(launch);
  if (readsSecret !== undefined) return { refused: readsSecret };
  const reach = sandboxReachRefusal({ domains: profile.sandbox.domains, allow: profile.allow, home: homeSettings(launch.claudeHome) });
  if (reach !== undefined) return { refused: reach };
  const chosenServers = servers(launch);
  if (typeof chosenServers === 'string') return { refused: chosenServers };
  const plugins = pluginChoice(launch);
  if (typeof plugins === 'string') return { refused: plugins };
  const denies = [...profile.deny, ...pathDenies(launch.secretPaths, launch.policyPaths)];
  return {
    options: {
      tools: [...new Set([...profile.tools, ...META_TOOLS])],
      disallowedTools: denies,
      ...modeOptions(mode),
      settingSources: ALL_SOURCES,
      settings: { ...plugins.settings, permissions: { allow: [...profile.allow] } },
      managedSettings: {
        permissions: { deny: denies, ask: [...profile.ask] },
      },
      strictMcpConfig: true,
      mcpServers: chosenServers,
      skills: [...profile.skills],
      sandbox: profileSandbox({
        sandbox: profile.sandbox,
        home: launch.home,
        claudeHome: launch.claudeHome,
        secretPaths: launch.secretPaths,
        policyPaths: launch.policyPaths,
        sshAgentSocket: launch.sshAgentSocket,
      }),
    },
  };
}
