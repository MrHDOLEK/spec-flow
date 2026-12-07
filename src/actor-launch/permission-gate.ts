import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { askOwnerPermission, type PermissionGateRun } from '../actor-callbacks/owner-permission.ts';
import { domainListed } from '../actor-callbacks/permission-rules.ts';
import type { OwnerAnswers } from '../actor-callbacks/launch-callbacks.ts';
import type { ActorRole } from '../core/process-engine/values/index.ts';
import { OWNER_DENIED, permissionReply } from '../owner-prompts/permission-reply.ts';

export type PermissionGateInput = {
  run: PermissionGateRun;
  role: ActorRole;
  owner: string;
  noteActor: string;
  sessionId: () => string;
  answers?: OwnerAnswers;
  domains?: readonly string[];
};

const SANDBOX_NETWORK = 'SandboxNetworkAccess';

function networkAnswer(input: Record<string, unknown>, domains: readonly string[]): PermissionResult {
  const host = typeof input.host === 'string' ? input.host : '';
  if (host !== '' && domainListed(host, domains)) return { behavior: 'allow', updatedInput: input };
  return { behavior: 'deny', message: `The sandbox reaches only the hosts the profile lists, and ${host || 'this host'} is not one of them. Go on without it.` };
}

export function permissionGate(gate: PermissionGateInput): CanUseTool {
  return async (toolName, input, options): Promise<PermissionResult> => {
    if (toolName === SANDBOX_NETWORK) return networkAnswer(input, gate.domains ?? []);
    const answered = gate.answers?.get(options.toolUseID);
    if (answered === 'allow') return { behavior: 'allow', updatedInput: input };
    if (answered === 'deny') return { behavior: 'deny', message: OWNER_DENIED };
    const outcome = await askOwnerPermission(gate, toolName, input, options.title ?? '');
    if (outcome.kind === 'granted') return { behavior: 'allow', updatedInput: input };
    return permissionReply(outcome, input);
  };
}
