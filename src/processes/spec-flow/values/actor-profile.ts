import type { AgentProfile, AgentSandbox, MachineSandboxKind, SandboxKind } from '#engine/values';

type Flattened<T> = { [K in keyof T]: T[K] };

export type ActorSandbox = Flattened<{ kind?: SandboxKind } & Omit<AgentSandbox, 'kind' | 'kindFrom' | 'machineKind'>>;

export type ActorProfile = Omit<AgentProfile, 'name' | 'lane' | 'toolServers' | 'sandbox'> & { actor: string; slice?: string; mcpServers: string[]; sandbox: ActorSandbox };

function resolvedSandbox({ kind, ...rest }: ActorSandbox, machineKind: MachineSandboxKind): AgentSandbox {
  return kind === undefined ? { ...rest, kind: machineKind, kindFrom: 'machine', machineKind } : { ...rest, kind, kindFrom: 'profile', machineKind };
}

export function agentProfileOf({ actor, slice, mcpServers, sandbox, ...rest }: ActorProfile, machineKind: MachineSandboxKind): AgentProfile {
  return { ...rest, name: actor, ...(slice === undefined ? {} : { lane: slice }), toolServers: mcpServers, sandbox: resolvedSandbox(sandbox, machineKind) };
}
