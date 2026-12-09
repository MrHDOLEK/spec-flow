import { ACTOR_MARKER_NAME, VAULT_KEY_NAME } from '../../processes/spec-flow/values/index.ts';
import { join } from 'node:path';
import { childEnvironment, type Environment } from '../../lib/child-environment/index.ts';

export const CLAUDE_HOME_NAME = 'SPEC_RUN_CLAUDE_HOME';
export const SSH_SOCKET_NAME = 'SSH_AUTH_SOCK';
export const CLAUDE_CONFIG_NAME = 'CLAUDE_CONFIG_DIR';
export const TOOL_APM_FOLDER = '.local/share/spec-run/apm';

export function claudeHomeOf(env: Environment, home: string): string {
  return env[CLAUDE_HOME_NAME] || join(home, '.claude');
}

export function skillsFolderOf(home: string): string {
  return join(home, TOOL_APM_FOLDER);
}

export type ActorEnvironmentChoice = { names?: readonly string[] | undefined; sshAgentSocket?: string | undefined; claudeHome?: string | undefined };

export function actorEnvironment(base: Environment, specId: string, choice: ActorEnvironmentChoice = {}): Environment {
  const env = childEnvironment(base, choice.names, [VAULT_KEY_NAME, CLAUDE_HOME_NAME, SSH_SOCKET_NAME, CLAUDE_CONFIG_NAME]);
  env[ACTOR_MARKER_NAME] = specId;
  if (choice.claudeHome) env[CLAUDE_CONFIG_NAME] = choice.claudeHome;
  if (choice.sshAgentSocket) env[SSH_SOCKET_NAME] = choice.sshAgentSocket;
  return env;
}
