import type { McpServerConfig, Options, SandboxSettings, SettingSource } from '@anthropic-ai/claude-agent-sdk';
import { modeNamed } from '#engine/rules';
import type { AgentProfile, LaunchLevel, ModeName } from '#engine/values';
import type { LaunchPlan } from '#processes/spec-flow/io';
import type { ConfiguredServer, PlannedOptions } from '#processes/spec-flow/values';
import type { CallLists } from './launch-callbacks.ts';

export type ModeOptions = Pick<Options, 'permissionMode' | 'allowDangerouslySkipPermissions'>;

const SDK_MODES: Record<LaunchLevel, ModeOptions> = {
  'ask-each': { permissionMode: 'default' },
  judged: { permissionMode: 'auto' },
  unchecked: { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true },
};

export function launchOptions(level: LaunchLevel): ModeOptions {
  return SDK_MODES[level];
}

export function modeLevel(name: ModeName, lists: Pick<CallLists, 'permissions'>): LaunchLevel {
  return modeNamed(lists.permissions, name)?.launch ?? 'ask-each';
}

export function modeOptions(name: ModeName, lists: Pick<CallLists, 'permissions'>): ModeOptions {
  return launchOptions(modeLevel(name, lists));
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

export type SdkServers = {
  flow: McpServerConfig;
  browser?: McpServerConfig | undefined;
  configured: Readonly<Record<string, ConfiguredServer>>;
};

const ALL_SOURCES: SettingSource[] = ['user', 'project', 'local'];

function sdkServer(server: ConfiguredServer): McpServerConfig {
  if (!('command' in server)) return { type: server.type, url: server.url, ...(server.headers === undefined ? {} : { headers: { ...server.headers } }) };
  return {
    ...(server.type === undefined ? {} : { type: server.type }),
    command: server.command,
    ...(server.args === undefined ? {} : { args: [...server.args] }),
    ...(server.env === undefined ? {} : { env: { ...server.env } }),
  };
}

function plannedServer(source: PlannedOptions['servers'][number], servers: SdkServers): McpServerConfig | undefined {
  if (source.source === 'flow') return servers.flow;
  if (source.source === 'browser') return servers.browser;
  const configured = servers.configured[source.name];
  return configured === undefined ? undefined : sdkServer(configured);
}

function sdkServers(planned: PlannedOptions['servers'], servers: SdkServers): Record<string, McpServerConfig> {
  const chosen: Record<string, McpServerConfig> = {};
  for (const source of planned) {
    const config = plannedServer(source, servers);
    if (config !== undefined) chosen[source.name] = config;
  }
  return chosen;
}

const SANDBOX_OFF: SandboxSettings = { enabled: false };

export function sdkSandbox(sandbox: PlannedOptions['sandbox']): SandboxSettings {
  if (sandbox.kind === 'host') return { ...SANDBOX_OFF };
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: false,
    excludedCommands: [...sandbox.outside],
    filesystem: {
      allowWrite: [...sandbox.write],
      denyWrite: [...sandbox.denyWrite],
      denyRead: [...sandbox.denyRead],
      allowRead: [...sandbox.read],
    },
    network: {
      allowedDomains: [...sandbox.domains],
      deniedDomains: [...sandbox.deniedDomains],
      strictAllowlist: true,
      allowUnixSockets: [...sandbox.unixSockets],
    },
  };
}

export function profileOptions(profile: AgentProfile, planned: PlannedOptions, servers: SdkServers): ProfileOptions {
  return {
    tools: [...planned.tools],
    disallowedTools: [...planned.denies],
    ...SDK_MODES[planned.launch],
    settingSources: ALL_SOURCES,
    settings: { disableAllHooks: true, enabledPlugins: { ...planned.enabledPlugins }, permissions: { allow: [...profile.allow] } },
    managedSettings: {
      permissions: { deny: [...planned.denies], ask: [...profile.ask] },
    },
    strictMcpConfig: true,
    mcpServers: sdkServers(planned.servers, servers),
    skills: [...profile.skills],
    sandbox: sdkSandbox(planned.sandbox),
  };
}

export type OptionsPlan = Pick<LaunchPlan<McpServerConfig>, 'profile' | 'options' | 'additionalDirectories' | 'systemPrompt' | 'browser'>;

export function planOptions(plan: OptionsPlan, flow: McpServerConfig, configured: Readonly<Record<string, ConfiguredServer>>): ProfileOptions {
  return {
    ...profileOptions(plan.profile, plan.options, { flow, browser: plan.browser?.config, configured }),
    additionalDirectories: [...plan.additionalDirectories],
    systemPrompt: { type: 'custom', prompt: plan.systemPrompt, snapshot: false },
  };
}
