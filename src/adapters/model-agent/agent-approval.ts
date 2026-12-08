import { type CallPolicy, decideCall } from '../../actor-callbacks/call-decision.ts';
import { placeHolds } from '../../actor-callbacks/input-paths.ts';
import { askOwnerPermission, type PermissionGateRun } from '../../actor-callbacks/owner-permission.ts';
import { OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL } from '../../owner-prompts/permission-reply.ts';
import { LISTED_TOOL_PREFIX, RUN_SIDE_COMMANDS, type RuleForm, ruleForm } from './agent-tool-rules.ts';

export type ApprovalVerdict = { allowed: true } | { allowed: false; message: string; away?: boolean };

export type AgentApprovalInput = {
  run: PermissionGateRun;
  owner: string;
  noteActor: string;
  sessionId: () => string;
  policy: CallPolicy;
  writeDenies: readonly string[];
  tools: readonly string[];
  runSideRefusal(name: string, args: readonly string[]): string | undefined;
};

export type AgentApproval = (toolName: string, args: unknown) => Promise<ApprovalVerdict>;

const ALLOWED: ApprovalVerdict = { allowed: true };

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function words(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function deniedWrite(form: RuleForm, denies: readonly string[]): string | undefined {
  const written = form.written;
  return written === undefined ? undefined : denies.find((denied) => placeHolds(denied, written));
}

function formRefusal(input: AgentApprovalInput, toolName: string, args: Record<string, unknown>, form: RuleForm | undefined): string | undefined {
  if (form === undefined) return `a tool the run does not know: ${toolName}`;
  if (!form.tool.startsWith(LISTED_TOOL_PREFIX) && !input.tools.includes(form.tool)) return `the profile does not list the tool ${form.tool}`;
  if (RUN_SIDE_COMMANDS.has(toolName)) {
    const refused = input.runSideRefusal(toolName, words(args.args));
    if (refused !== undefined) return refused;
  }
  const denied = deniedWrite(form, input.writeDenies);
  return denied === undefined ? undefined : `a write the sandbox denies: ${denied}`;
}

export function agentApproval(input: AgentApprovalInput): AgentApproval {
  const places = { worktree: input.policy.cwd, home: input.policy.home };
  return async (toolName, args) => {
    const given = record(args);
    const form = ruleForm(toolName, given, places);
    const decision = formRefusal(input, toolName, given, form) ?? (form ? decideCall(form.tool, form.input, input.policy, form.shellCwd) : undefined);
    const tool = form?.tool ?? toolName;
    const reason = typeof decision === 'string' ? decision : decision?.kind === 'refuse' ? decision.reason : undefined;
    if (reason !== undefined) {
      await input.run.noteLog(input.noteActor, `run refused: ${tool}: ${reason}`);
      return { allowed: false, message: `The run refused this call: ${reason}.` };
    }
    if (form === undefined || (typeof decision === 'object' && decision.kind === 'pass')) return ALLOWED;
    const outcome = await askOwnerPermission({ run: input.run, owner: input.owner, noteActor: input.noteActor, sessionId: input.sessionId }, tool, form.input, '');
    if (outcome.kind === 'away') return { allowed: false, message: OWNER_AWAY_AT_PERMISSION, away: true };
    if (outcome.kind === 'withdrawn') return { allowed: false, message: OWNER_INTERRUPTED_CALL };
    return outcome.kind === 'deny' ? { allowed: false, message: OWNER_DENIED } : ALLOWED;
  };
}
