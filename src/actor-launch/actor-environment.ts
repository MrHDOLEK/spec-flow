import { ACTOR_MARKER_NAME, type Environment } from '../flow-contracts/actor-environment.ts';
import { withoutVaultKey } from '../flow-record/child-environment.ts';

export const CLAUDE_HOME_NAME = 'SPEC_RUN_CLAUDE_HOME';
export const SSH_SOCKET_NAME = 'SSH_AUTH_SOCK';
export const CLAUDE_CONFIG_NAME = 'CLAUDE_CONFIG_DIR';

export type ActorEnvironmentChoice = { names?: readonly string[] | undefined; sshAgentSocket?: string | undefined; claudeHome?: string | undefined };

function listed(env: Environment, names: readonly string[] | undefined): Environment {
  if (names === undefined) return env;
  const allowed = new Set(names);
  return Object.fromEntries(Object.entries(env).filter(([name]) => allowed.has(name)));
}

export function actorEnvironment(base: Environment, specId: string, choice: ActorEnvironmentChoice = {}): Environment {
  const env = listed(withoutVaultKey(base), choice.names);
  delete env[CLAUDE_HOME_NAME];
  delete env[SSH_SOCKET_NAME];
  delete env[CLAUDE_CONFIG_NAME];
  env[ACTOR_MARKER_NAME] = specId;
  if (choice.claudeHome) env[CLAUDE_CONFIG_NAME] = choice.claudeHome;
  if (choice.sshAgentSocket) env[SSH_SOCKET_NAME] = choice.sshAgentSocket;
  return env;
}
