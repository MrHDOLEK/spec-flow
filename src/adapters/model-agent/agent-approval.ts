import { randomUUID } from 'node:crypto';
import { askPermission } from '../../core/process-engine/operators/index.ts';
import { ownerPermissionHost, type PermissionGateRun } from '../../processes/spec-flow/io/index.ts';
import { type CallJudge, OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL } from '../../processes/spec-flow/values/index.ts';
import type { CallHost } from '../../core/process-engine/io/index.ts';
import { CALL_NOT_ALLOWED, type CallVerdict, callQuestion, callRefusalText, humanAllows, type ToolCall } from '../../core/process-engine/values/index.ts';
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
  policy: CallJudge;
  calls?: CallHost | undefined;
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

function deniedWrite(form: RuleForm, denies: readonly string[], holds: CallJudge['holds']): string | undefined {
  const written = form.written;
  return written === undefined ? undefined : denies.find((denied) => holds(denied, written));
}

function checkedForm(rules: FormRules, toolName: string, args: Record<string, unknown>, places: RulePlaces, holds: CallJudge['holds']): RuleForm | FormRefusal {
  const form = ruleForm(toolName, args, places);
  if (form === undefined) return { refused: `a tool the run does not know: ${toolName}`, tool: toolName };
  if (!form.tool.startsWith(LISTED_TOOL_PREFIX) && !rules.tools.includes(form.tool)) return { refused: `the profile does not list the tool ${form.tool}`, tool: form.tool };
  if (RUN_SIDE_COMMANDS.has(toolName)) {
    const refused = rules.runSideRefusal(toolName, words(args.args));
    if (refused !== undefined) return { refused, tool: form.tool };
  }
  const denied = deniedWrite(form, rules.writeDenies, holds);
  return denied === undefined ? form : { refused: `a write the sandbox denies: ${denied}`, tool: form.tool };
}

async function refusedCall(rules: FormRules, tool: string, reason: string): Promise<ApprovalVerdict> {
  await rules.run.noteLog(rules.noteActor, `run refused: ${tool}: ${reason}`);
  return { allowed: false, message: callRefusalText(reason) };
}

async function hostVerdict(calls: CallHost, call: Omit<ToolCall, 'moment'>): Promise<CallVerdict> {
  const first = await calls.decideCall({ ...call, moment: 'before-call' });
  return first.kind === 'ask' || first.kind === 'defer' ? calls.decideCall({ ...call, moment: 'runner-asks' }) : first;
}

async function humanVerdict(calls: CallHost, input: AgentApprovalInput, call: ToolCall): Promise<ApprovalVerdict> {
  const result = await calls.askHuman([callQuestion(randomUUID(), call, input.run.redactor)]);
  return humanAllows(result) ? ALLOWED : { allowed: false, message: CALL_NOT_ALLOWED };
}

async function hostedVerdict(input: AgentApprovalInput, form: RuleForm): Promise<ApprovalVerdict | undefined> {
  const { calls } = input;
  if (calls === undefined) return undefined;
  const call = { kind: toolCallKind(form.tool), name: form.tool, input: form.input };
  const verdict = await hostVerdict(calls, call);
  if (verdict.kind === 'defer') return undefined;
  if (verdict.kind === 'pass') return ALLOWED;
  if (verdict.kind === 'refuse') return { allowed: false, message: callRefusalText(verdict.reason) };
  return humanVerdict(calls, input, { ...call, moment: 'runner-asks' });
}

async function ownVerdict(input: AgentApprovalInput, form: RuleForm): Promise<ApprovalVerdict> {
  const decision = input.policy.decide(form.tool, form.input, form.shellCwd);
  if (decision.kind === 'refuse') return refusedCall(input, form.tool, decision.reason);
  if (decision.kind === 'pass') return ALLOWED;
  const outcome = await askPermission(ownerPermissionHost({ run: input.run, owner: input.owner, noteActor: input.noteActor, sessionId: input.sessionId }), { tool: form.tool, input: form.input, title: '' });
  if (outcome.kind === 'away') return { allowed: false, message: OWNER_AWAY_AT_PERMISSION, away: true };
  if (outcome.kind === 'withdrawn') return { allowed: false, message: OWNER_INTERRUPTED_CALL };
  return outcome.kind === 'deny' ? { allowed: false, message: OWNER_DENIED } : ALLOWED;
}

export function agentApproval(input: AgentApprovalInput): AgentApproval {
  const places = { worktree: input.policy.cwd, home: input.policy.home };
  return async (toolName, args) => {
    const form = checkedForm(input, toolName, record(args), places, input.policy.holds);
    if ('refused' in form) return refusedCall(input, form.tool, form.refused);
    return (await hostedVerdict(input, form)) ?? ownVerdict(input, form);
  };
}
