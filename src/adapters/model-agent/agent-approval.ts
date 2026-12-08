import { randomUUID } from 'node:crypto';
import { type CallPolicy, decideCall } from '../../actor-callbacks/call-decision.ts';
import { placeHolds } from '../../actor-callbacks/input-paths.ts';
import { askOwnerPermission, type PermissionGateRun } from '../../actor-callbacks/owner-permission.ts';
import { OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL } from '../../owner-prompts/permission-reply.ts';
import type { TurnHost } from '../../core/process-engine/io/index.ts';
import { CALL_NOT_ALLOWED, type CallVerdict, callQuestion, humanAllows, type ToolCall, WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { LISTED_TOOL_PREFIX, RUN_SIDE_COMMANDS, type RuleForm, type RulePlaces, ruleForm, toolCallKind } from './agent-tool-rules.ts';

export type ApprovalVerdict = { allowed: true } | { allowed: false; message: string; away?: boolean };

export type SandboxRules = {
  writeDenies: readonly string[];
  runSideRefusal(name: string, args: readonly string[]): string | undefined;
};

type FormRules = SandboxRules & {
  run: Pick<PermissionGateRun, 'noteLog'>;
  noteActor: string;
  tools: readonly string[];
};

export type AgentApprovalInput = FormRules & {
  run: PermissionGateRun;
  owner: string;
  sessionId: () => string;
  policy: CallPolicy;
};

export type HostApprovalInput = FormRules & {
  places: RulePlaces;
  redactor: Redactor;
  decide(call: ToolCall): Promise<CallVerdict>;
  askHuman: TurnHost['askHuman'];
};

export type AgentApproval = (toolName: string, args: unknown) => Promise<ApprovalVerdict>;

type FormRefusal = { refused: string; tool: string };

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

function checkedForm(rules: FormRules, toolName: string, args: Record<string, unknown>, places: RulePlaces): RuleForm | FormRefusal {
  const form = ruleForm(toolName, args, places);
  if (form === undefined) return { refused: `a tool the run does not know: ${toolName}`, tool: toolName };
  if (!form.tool.startsWith(LISTED_TOOL_PREFIX) && !rules.tools.includes(form.tool)) return { refused: `the profile does not list the tool ${form.tool}`, tool: form.tool };
  if (RUN_SIDE_COMMANDS.has(toolName)) {
    const refused = rules.runSideRefusal(toolName, words(args.args));
    if (refused !== undefined) return { refused, tool: form.tool };
  }
  const denied = deniedWrite(form, rules.writeDenies);
  return denied === undefined ? form : { refused: `a write the sandbox denies: ${denied}`, tool: form.tool };
}

async function refusedCall(rules: FormRules, tool: string, reason: string): Promise<ApprovalVerdict> {
  await rules.run.noteLog(rules.noteActor, `run refused: ${tool}: ${reason}`);
  return { allowed: false, message: `The run refused this call: ${reason}.` };
}

export function agentApproval(input: AgentApprovalInput): AgentApproval {
  const places = { worktree: input.policy.cwd, home: input.policy.home };
  return async (toolName, args) => {
    const form = checkedForm(input, toolName, record(args), places);
    if ('refused' in form) return refusedCall(input, form.tool, form.refused);
    const decision = decideCall(form.tool, form.input, input.policy, form.shellCwd);
    if (decision.kind === 'refuse') return refusedCall(input, form.tool, decision.reason);
    if (decision.kind === 'pass') return ALLOWED;
    const outcome = await askOwnerPermission({ run: input.run, owner: input.owner, noteActor: input.noteActor, sessionId: input.sessionId }, form.tool, form.input, '');
    if (outcome.kind === 'away') return { allowed: false, message: OWNER_AWAY_AT_PERMISSION, away: true };
    if (outcome.kind === 'withdrawn') return { allowed: false, message: OWNER_INTERRUPTED_CALL };
    return outcome.kind === 'deny' ? { allowed: false, message: OWNER_DENIED } : ALLOWED;
  };
}

async function hostVerdict(input: HostApprovalInput, call: Omit<ToolCall, 'moment'>): Promise<CallVerdict> {
  const first = await input.decide({ ...call, moment: 'before-call' });
  return first.kind === 'ask' || first.kind === 'defer' ? input.decide({ ...call, moment: 'runner-asks' }) : first;
}

async function humanVerdict(input: HostApprovalInput, call: ToolCall): Promise<ApprovalVerdict> {
  const result = await input.askHuman([callQuestion(randomUUID(), call, input.redactor)]);
  return humanAllows(result) ? ALLOWED : { allowed: false, message: CALL_NOT_ALLOWED };
}

export function hostApproval(input: HostApprovalInput): AgentApproval {
  return async (toolName, args) => {
    if (toolName === WRITE_HAND_OFF) return ALLOWED;
    const form = checkedForm(input, toolName, record(args), input.places);
    if ('refused' in form) return refusedCall(input, form.tool, form.refused);
    const call = { kind: toolCallKind(form.tool), name: form.tool, input: form.input };
    const verdict = await hostVerdict(input, call);
    if (verdict.kind === 'pass') return ALLOWED;
    if (verdict.kind === 'refuse') return { allowed: false, message: `The run refused this call: ${verdict.reason}.` };
    return humanVerdict(input, { ...call, moment: 'runner-asks' });
  };
}
