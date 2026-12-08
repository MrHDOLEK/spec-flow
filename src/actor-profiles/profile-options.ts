import type { McpServerConfig, Options, SettingSource } from '@anthropic-ai/claude-agent-sdk';
import { META_TOOLS } from '../actor-callbacks/call-decision.ts';
import { pathInside } from '../actor-callbacks/input-paths.ts';
import { type ActorProfile, BROWSER_SERVER_NAME, type LaunchLevel, type ModeName } from '../core/process-engine/values/index.ts';
import { modeNamed, unknownMode } from '../core/process-engine/rules/index.ts';
import type { ProcessDefinition } from '../core/process-engine/api/index.ts';
import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { DEFAULT_PERMISSIONS } from '../processes/spec-flow/rules/index.ts';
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
  permissionMode?: ModeName | undefined;
  uid?: number | undefined;
  definition?: ModeLists | undefined;
};

export type ModeLists = Pick<ProcessDefinition<unknown, unknown>, 'name' | 'permissions'>;

export type ModeOptions = Pick<Options, 'permissionMode' | 'allowDangerouslySkipPermissions'>;

const SDK_MODES: Record<LaunchLevel, ModeOptions> = {
  'ask-each': { permissionMode: 'default' },
  judged: { permissionMode: 'auto' },
  unchecked: { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true },
};

export function modeOptions(name: ModeName, lists: ModeLists = specFlow): ModeOptions {
  return SDK_MODES[modeNamed(lists.permissions, name)?.launch ?? 'ask-each'];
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
  const lists = launch.definition ?? specFlow;
  const name = launch.permissionMode ?? DEFAULT_PERMISSIONS.start;
  const mode = modeNamed(lists.permissions, name);
  if (mode === undefined) return { refused: unknownMode(lists, name) };
  const asRoot = mode.refusal({ uid: launch.uid ?? process.getuid?.() });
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
      ...SDK_MODES[mode.launch],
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
