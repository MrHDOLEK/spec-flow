import type { AgentSandbox } from './agent-profile.ts';
import type { SandboxKindOrigin } from './runner-sandbox.ts';

const KIND_ORIGINS: Readonly<Record<SandboxKindOrigin, string>> = { profile: "the profile's own sandbox.kind", machine: 'the machine setting sandbox.kind' };

type KindChoice = Pick<AgentSandbox, 'kind' | 'kindFrom' | 'machineKind'>;

export function sandboxKindOrigin(origin: SandboxKindOrigin, place?: string): string {
  return place === undefined ? KIND_ORIGINS[origin] : `${KIND_ORIGINS[origin]} in ${place}`;
}

function sandboxKindText(kind: KindChoice['kind'], origin: string): string {
  return `sandbox: ${kind} (${origin})`;
}

export function sandboxKindLine({ kind, kindFrom, machineKind }: KindChoice): string | undefined {
  if (kind !== 'host' && kind === machineKind) return undefined;
  return sandboxKindText(kind, sandboxKindOrigin(kindFrom));
}
