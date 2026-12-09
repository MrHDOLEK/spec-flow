import type { AgentProfile } from '../../../core/process-engine/values/index.ts';

export type ActorProfile = Omit<AgentProfile, 'name' | 'lane' | 'toolServers'> & { actor: string; slice?: string; mcpServers: string[] };

export function agentProfileOf({ actor, slice, mcpServers, ...rest }: ActorProfile): AgentProfile {
  return { ...rest, name: actor, ...(slice === undefined ? {} : { lane: slice }), toolServers: mcpServers };
}
