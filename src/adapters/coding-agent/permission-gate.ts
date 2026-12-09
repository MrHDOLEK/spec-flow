import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { askPermission } from '../../core/process-engine/operators/index.ts';
import { ownerPermissionHost, type PermissionGateRun } from '../../processes/spec-flow/io/index.ts';
import { OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL } from '../../processes/spec-flow/values/index.ts';
import { domainListed } from '../../core/process-engine/rules/index.ts';
import type { OwnerAnswers } from './launch-callbacks.ts';
import { type TurnRole, CALL_NOT_ALLOWED, callRefusalText, type PermissionOutcome } from '../../core/process-engine/values/index.ts';
import type { CallHost } from '../../core/process-engine/io/index.ts';
import { hostedCall, humanAllowsCall } from './hosted-calls.ts';

export type PermissionGateInput = {
  run: PermissionGateRun;
  role: TurnRole;
  owner: string;
  noteActor: string;
  sessionId: () => string;
  answers?: OwnerAnswers;
  domains?: readonly string[];
  calls?: CallHost;
};

const SANDBOX_NETWORK = 'SandboxNetworkAccess';

export function permissionReply(outcome: PermissionOutcome, input: Record<string, unknown>): PermissionResult {
  if (outcome.kind === 'allow') return { behavior: 'allow', updatedInput: input };
  if (outcome.kind === 'deny') return { behavior: 'deny', message: OWNER_DENIED };
  if (outcome.kind === 'withdrawn') return { behavior: 'deny', message: OWNER_INTERRUPTED_CALL };
  return { behavior: 'deny', message: OWNER_AWAY_AT_PERMISSION, interrupt: true };
}

function networkAnswer(input: Record<string, unknown>, domains: readonly string[]): PermissionResult {
  const host = typeof input.host === 'string' ? input.host : '';
  if (host !== '' && domainListed(host, domains)) return { behavior: 'allow', updatedInput: input };
  return { behavior: 'deny', message: `The sandbox reaches only the hosts the profile lists, and ${host || 'this host'} is not one of them. Go on without it.` };
}

async function hostAnswer(gate: PermissionGateInput, toolName: string, input: Record<string, unknown>, id: string): Promise<PermissionResult | undefined> {
  const { calls } = gate;
  if (calls === undefined) return undefined;
  const call = hostedCall(toolName, input, 'runner-asks');
  const verdict = await calls.decideCall(call);
  if (verdict.kind === 'defer') return undefined;
  if (verdict.kind === 'refuse') return { behavior: 'deny', message: callRefusalText(verdict.reason) };
  const allowed = verdict.kind === 'pass' || (await humanAllowsCall(calls, id, call, gate.run.redactor));
  return allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: CALL_NOT_ALLOWED };
}

export function permissionGate(gate: PermissionGateInput): CanUseTool {
  return async (toolName, input, options): Promise<PermissionResult> => {
    if (toolName === SANDBOX_NETWORK) return networkAnswer(input, gate.domains ?? []);
    const answered = gate.answers?.get(options.toolUseID);
    if (answered === 'allow') return { behavior: 'allow', updatedInput: input };
    if (answered === 'deny') return { behavior: 'deny', message: OWNER_DENIED };
    const hosted = await hostAnswer(gate, toolName, input, options.toolUseID);
    if (hosted !== undefined) return hosted;
    const outcome = await askPermission(ownerPermissionHost(gate), { tool: toolName, input, title: options.title ?? '' });
    if (outcome.kind === 'granted') return { behavior: 'allow', updatedInput: input };
    return permissionReply(outcome, input);
  };
}
