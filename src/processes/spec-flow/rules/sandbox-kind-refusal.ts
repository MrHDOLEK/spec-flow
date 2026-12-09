import type { AgentProfile, MachineFacts, Runner } from '#engine/values';
import { dockerOnRunner, HOST_AS_ROOT } from '../values/index.ts';

export const ROOT_UID = 0;

const DOCKER_RUNNERS: ReadonlySet<Runner> = new Set(['mastra-agent']);

function runsAsRoot(machine: MachineFacts): boolean {
  return machine.uid === ROOT_UID || machine.sudoUser !== undefined;
}

export function sandboxKindRefusal(profile: AgentProfile, machine: MachineFacts): string | undefined {
  const { kind } = profile.sandbox;
  if (kind === 'host' && runsAsRoot(machine)) return HOST_AS_ROOT;
  if (kind === 'docker' && !DOCKER_RUNNERS.has(profile.runner)) return dockerOnRunner(profile.name, profile.runner);
  return undefined;
}
