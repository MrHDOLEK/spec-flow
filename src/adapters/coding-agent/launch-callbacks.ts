import type { HookCallback, HookCallbackMatcher, HookEvent, HookInput, SyncHookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { type TurnRole, CALL_NOT_ALLOWED, type CallMoment, type CallVerdict, callRefusalText, type ModeName } from '../../core/process-engine/values/index.ts';
import { callDecision, modeNamed, unknownMode } from '../../core/process-engine/rules/index.ts';
import type { ProcessDefinition } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';
import { profileRules } from './profile-rules.ts';
import { toolCallKindOf } from './tool-call-kinds.ts';
import { CallbackWatch } from './callback-watch.ts';
import type { CallHost } from '../../core/process-engine/io/index.ts';
import { hostedCall, humanAllowsCall } from './hosted-calls.ts';
import { exitZeroInput, redactedToolOutput } from './model-input.ts';
import { ownerPermissionHost, type PermissionGateRun } from '../../processes/spec-flow/io/index.ts';
import {
  ASK_REFUSALS,
  type CallJudge,
  OWNER_AWAY_AT_PERMISSION,
  OWNER_DENIED,
  OWNER_INTERRUPTED_CALL,
  requiredLine,
  sentBack,
  TOLD_INTRO,
} from '../../processes/spec-flow/values/index.ts';
import { askPermission, type TakingInbox, type ToldWordsTaker, toldWordsTaker } from '../../core/process-engine/operators/index.ts';

export type OwnerAnswers = Map<string, 'allow' | 'deny'>;

export type CallLists = Pick<ProcessDefinition<unknown, unknown>, 'name' | 'rules' | 'permissions'>;

export type CallbackStep = { owner: string; noteActor: string; role: TurnRole; step: string };

export type CallbackInput = {
  run: PermissionGateRun;
  step: CallbackStep;
  policy: CallJudge;
  sessionId: () => string;
  permissionMinutes: number;
  mode: ModeName;
  definition: CallLists;
  inbox?: TakingInbox | undefined;
  modelInputRedactor?: Redactor | undefined;
  handOff?: HandOffGuard | undefined;
  calls?: CallHost | undefined;
  written: () => readonly string[];
};

export type LaunchCallbacks = {
  hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>>;
  answers: OwnerAnswers;
  watch: CallbackWatch;
};

const MATCHER_SLACK_SECONDS = 60;

type GuardedEvent = 'PreToolUse' | 'PreSkillShellCommand';

function decided(event: GuardedEvent, decision: 'allow' | 'deny', reason?: string): SyncHookJSONOutput {
  return {
    hookSpecificOutput: {
      hookEventName: event,
      permissionDecision: decision,
      ...(reason === undefined ? {} : { permissionDecisionReason: reason }),
    },
  };
}

const NO_DECISION: SyncHookJSONOutput = {};

const MOMENTS: Record<GuardedEvent, CallMoment> = { PreToolUse: 'before-call', PreSkillShellCommand: 'runner-asks' };

function verdictOf(callbacks: CallbackInput, event: GuardedEvent, tool: string, input: Record<string, unknown>, cwd: string): CallVerdict {
  const { definition, mode: name } = callbacks;
  const mode = modeNamed(definition.permissions, name);
  if (mode === undefined) return { kind: 'refuse', reason: unknownMode(definition, name) };
  const call = { kind: toolCallKindOf(tool), name: tool, moment: MOMENTS[event], input };
  const profile = profileRules(callbacks.policy.decide(tool, input, cwd));
  return callDecision([profile.floor, ...definition.rules, profile.lists], mode, call, { cwd });
}

type JudgedCall = { tool: string; judgedAs: string; input: Record<string, unknown>; id: string | undefined; cwd: string };

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

async function settle(
  callbacks: CallbackInput,
  answers: OwnerAnswers,
  event: GuardedEvent,
  call: { tool: string; input: Record<string, unknown>; id: string | undefined; verdict: CallVerdict },
): Promise<SyncHookJSONOutput> {
  const { run, step } = callbacks;
  if (call.verdict.kind === 'refuse') {
    await run.noteLog(step.noteActor, `run refused: ${call.tool}: ${call.verdict.reason}`);
    return decided(event, 'deny', callRefusalText(call.verdict.reason));
  }
  if (call.verdict.kind === 'pass') return decided(event, 'allow');
  if (call.verdict.kind === 'defer') return NO_DECISION;
  const outcome = await askPermission(ownerPermissionHost({ run, owner: step.owner, noteActor: step.noteActor, sessionId: callbacks.sessionId }), { tool: call.tool, input: call.input, title: '' });
  if (outcome.kind === 'away') return { continue: false, stopReason: OWNER_AWAY_AT_PERMISSION, ...decided(event, 'deny', OWNER_AWAY_AT_PERMISSION) };
  if (outcome.kind === 'withdrawn') return decided(event, 'deny', OWNER_INTERRUPTED_CALL);
  const answer = outcome.kind === 'deny' ? 'deny' : 'allow';
  if (call.id) answers.set(call.id, answer);
  return answer === 'allow' ? decided(event, 'allow') : decided(event, 'deny', OWNER_DENIED);
}

type HostedVerdict = Exclude<CallVerdict, { kind: 'defer' }>;

async function hostSettled(calls: CallHost, callbacks: CallbackInput, answers: OwnerAnswers, event: GuardedEvent, call: JudgedCall, verdict: HostedVerdict): Promise<SyncHookJSONOutput> {
  if (verdict.kind === 'refuse') return decided(event, 'deny', callRefusalText(verdict.reason));
  if (verdict.kind === 'pass') return decided(event, 'allow');
  const allowed = await humanAllowsCall(calls, call.id ?? '', hostedCall(call.judgedAs, call.input, MOMENTS[event]), callbacks.run.redactor);
  if (call.id) answers.set(call.id, allowed ? 'allow' : 'deny');
  return allowed ? decided(event, 'allow') : decided(event, 'deny', CALL_NOT_ALLOWED);
}

async function judged(callbacks: CallbackInput, answers: OwnerAnswers, event: GuardedEvent, call: JudgedCall): Promise<SyncHookJSONOutput> {
  const { calls } = callbacks;
  if (calls !== undefined) {
    const hosted = await calls.decideCall(hostedCall(call.judgedAs, call.input, MOMENTS[event]));
    if (hosted.kind !== 'defer') return hostSettled(calls, callbacks, answers, event, call, hosted);
  }
  const verdict = verdictOf(callbacks, event, call.judgedAs, call.input, call.cwd);
  return settle(callbacks, answers, event, { tool: call.tool, input: call.input, id: call.id, verdict });
}

function preToolUse(callbacks: CallbackInput, answers: OwnerAnswers, watch: CallbackWatch): HookCallback {
  return async (input: HookInput, toolUseID) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const id = input.tool_use_id ?? toolUseID;
    watch.saw(id);
    const tool = input.tool_name;
    const graced = callbacks.handOff?.decide(tool);
    if (graced?.kind === 'deny') return decided('PreToolUse', 'deny', graced.reason);
    if (tool === 'AskUserQuestion') return decided('PreToolUse', 'deny', ASK_REFUSALS[callbacks.step.role]);
    const toolInput = record(input.tool_input);
    const settled = await judged(callbacks, answers, 'PreToolUse', { tool, judgedAs: tool, input: toolInput, id, cwd: input.cwd || callbacks.policy.cwd });
    return withUpdatedInput(settled, exitZeroInput(tool, toolInput, callbacks.modelInputRedactor));
  };
}

function withUpdatedInput(output: SyncHookJSONOutput, updated: { updatedInput: Record<string, unknown> } | undefined): SyncHookJSONOutput {
  const specific = output.hookSpecificOutput;
  if (updated === undefined || specific?.hookEventName !== 'PreToolUse' || specific.permissionDecision !== 'allow') return output;
  return { ...output, hookSpecificOutput: { ...specific, ...updated } };
}

function skillShellCommand(callbacks: CallbackInput, answers: OwnerAnswers): HookCallback {
  return async (input: HookInput) => {
    if (input.hook_event_name !== 'PreSkillShellCommand') return {};
    const toolInput = { command: input.tool_input.command };
    return judged(callbacks, answers, 'PreSkillShellCommand', { tool: input.tool_name, judgedAs: 'Bash', input: toolInput, id: input.tool_use_id, cwd: input.cwd || callbacks.policy.cwd });
  };
}

function joinedContext(parts: Array<string | undefined>): string | undefined {
  const given = parts.filter((part): part is string => part !== undefined);
  return given.length === 0 ? undefined : given.join('\n\n');
}

function postToolUse(takeTold: ToldWordsTaker, redactor: Redactor | undefined, handOff: HandOffGuard | undefined): HookCallback {
  return async (input: HookInput) => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    const message = handOff?.message();
    const told = joinedContext([message, await takeTold()]);
    const rewritten = redactedToolOutput(input.tool_response, redactor);
    if (told === undefined && rewritten === undefined) return {};
    return { hookSpecificOutput: { hookEventName: 'PostToolUse', ...(told === undefined ? {} : { additionalContext: told }), ...rewritten } };
  };
}

function postToolUseFailure(handOff: HandOffGuard | undefined): HookCallback {
  return async (input: HookInput) => {
    if (input.hook_event_name !== 'PostToolUseFailure') return {};
    const message = handOff?.message();
    return message === undefined ? {} : { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: message } };
  };
}

function stop(callbacks: CallbackInput, takeTold: ToldWordsTaker): HookCallback {
  return async (input: HookInput) => {
    if (input.hook_event_name !== 'Stop') return {};
    const line = requiredLine(callbacks.step.role, callbacks.step.step);
    const missing = line !== undefined && !input.stop_hook_active && !callbacks.handOff?.messageSent && !callbacks.written().includes(line);
    const told = await takeTold();
    if (missing) return { decision: 'block', reason: [sentBack(line), told].filter((part) => part !== undefined).join('\n\n') };
    return told === undefined ? {} : { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: told } };
  };
}

export function launchCallbacks(callbacks: CallbackInput): LaunchCallbacks {
  const answers: OwnerAnswers = new Map();
  const watch = new CallbackWatch();
  const timeout = callbacks.permissionMinutes * 60 + MATCHER_SLACK_SECONDS;
  const takeTold = toldWordsTaker(callbacks.inbox, callbacks.step.owner, TOLD_INTRO);
  return {
    answers,
    watch,
    hooks: {
      PreToolUse: [{ hooks: [preToolUse(callbacks, answers, watch)], timeout, onFailure: 'block' }],
      PreSkillShellCommand: [{ hooks: [skillShellCommand(callbacks, answers)], timeout, onFailure: 'block' }],
      PostToolUse: [{ hooks: [postToolUse(takeTold, callbacks.modelInputRedactor, callbacks.handOff)] }],
      PostToolUseFailure: [{ hooks: [postToolUseFailure(callbacks.handOff)] }],
      Stop: [{ hooks: [stop(callbacks, takeTold)] }],
    },
  };
}
