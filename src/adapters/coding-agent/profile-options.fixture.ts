import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { PermissionMode } from '../../core/process-engine/rules/index.ts';
import type { AgentProfile, ModeName } from '../../core/process-engine/values/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { plannedOptions } from '../../processes/spec-flow/rules/index.ts';
import type { ConfiguredServer, ModeLists } from '../../processes/spec-flow/values/index.ts';
import { claudeHomeFacts } from './claude-home.ts';
import { type ProfileOptions, planOptions } from './profile-options.ts';

export type ProfileLaunch = {
  profile: AgentProfile;
  home: string;
  claudeHome: string;
  policyPaths: readonly string[];
  secretPaths: readonly string[];
  flowServer: McpServerConfig;
  browserServer?: McpServerConfig | undefined;
  servers: Readonly<Record<string, ConfiguredServer>>;
  sshAgentSocket?: string | undefined;
  permissionMode?: ModeName | undefined;
  uid?: number | undefined;
  definition?: ModeLists<PermissionMode> | undefined;
};

function browserHandle(config: McpServerConfig | undefined) {
  return config === undefined ? undefined : { config, profileFolder: '', close: async () => {} };
}

export function launchedProfileOptions(launch: ProfileLaunch): { options: ProfileOptions } | { refused: string } {
  const planned = plannedOptions({
    profile: launch.profile,
    home: launch.home,
    claudeHome: launch.claudeHome,
    claudeFacts: claudeHomeFacts(launch.claudeHome, launch.profile.plugins),
    policyPaths: launch.policyPaths,
    secretPaths: launch.secretPaths,
    servers: launch.servers,
    servesBrowser: launch.browserServer !== undefined,
    definition: launch.definition ?? specFlow,
    sshAgentSocket: launch.sshAgentSocket,
    permissionMode: launch.permissionMode,
    uid: launch.uid ?? process.getuid?.(),
  });
  if ('refused' in planned) return planned;
  const plan = { profile: launch.profile, options: planned, additionalDirectories: [], systemPrompt: '', browser: browserHandle(launch.browserServer) };
  return { options: planOptions(plan, launch.flowServer, launch.servers) };
}
