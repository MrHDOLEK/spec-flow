import type { HookCallback, HookCallbackMatcher, HookEvent, HookInput, SyncHookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { type ActorRole, type CallMoment, type CallVerdict, callRefusalText, type ModeName } from '../../core/process-engine/values/index.ts';
import { callDecision, modeNamed, unknownMode } from '../../core/process-engine/rules/index.ts';
import type { ProcessDefinition } from '../../core/process-engine/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { DEFAULT_PERMISSIONS } from '../../processes/spec-flow/rules/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';
import { OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL } from '../../owner-prompts/permission-reply.ts';
import { type CallPolicy, decideCall, profileRules, toolCallKind } from '../../actor-callbacks/call-decision.ts';
import { CallbackWatch } from './callback-watch.ts';
import { exitZeroInput, redactedToolOutput } from '../../actor-callbacks/model-input.ts';
import { ASK_REFUSALS, askOwnerPermission, type PermissionGateRun } from '../../actor-callbacks/owner-permission.ts';
import { requiredLine, sentBack } from '../../actor-callbacks/step-lines.ts';
import { type TakingInbox, type ToldWordsTaker, toldWordsTaker } from '../../actor-callbacks/told-words.ts';

export type OwnerAnswers = Map<string, 'allow' | 'deny'>;

export type CallLists = Pick<ProcessDefinition<unknown, unknown>, 'name' | 'rules' | 'permissions'>;

export type CallbackStep = { owner: string; noteActor: string; role: ActorRole; step: string };

export type CallbackInput = {
  run: PermissionGateRun;
  step: CallbackStep;
  policy: CallPolicy;
  sessionId: () => string;
  permissionMinutes: number;
  mode?: ModeName | undefined;
  definition?: CallLists | undefined;
  inbox?: TakingInbox | undefined;
  modelInputRedactor?: Redactor | undefined;
  handOff?: HandOffGuard | undefined;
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
  const definition = callbacks.definition ?? specFlow;
  const name = callbacks.mode ?? DEFAULT_PERMISSIONS.start;
  const mode = modeNamed(definition.permissions, name);
  if (mode === undefined) return { kind: 'refuse', reason: unknownMode(definition, name) };
  const call = { kind: toolCallKind(tool), name: tool, moment: MOMENTS[event], input };
  const profile = profileRules(decideCall(tool, input, callbacks.policy, cwd));
  return callDecision([profile.floor, ...definition.rules, profile.lists], mode, call, { cwd });
}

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
  const outcome = await askOwnerPermission({ run, owner: step.owner, noteActor: step.noteActor, sessionId: callbacks.sessionId }, call.tool, call.input, '');
  if (outcome.kind === 'away') return { continue: false, stopReason: OWNER_AWAY_AT_PERMISSION, ...decided(event, 'deny', OWNER_AWAY_AT_PERMISSION) };
  if (outcome.kind === 'withdrawn') return decided(event, 'deny', OWNER_INTERRUPTED_CALL);
  const answer = outcome.kind === 'deny' ? 'deny' : 'allow';
  if (call.id) answers.set(call.id, answer);
  return answer === 'allow' ? decided(event, 'allow') : decided(event, 'deny', OWNER_DENIED);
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
    const settled = await settle(callbacks, answers, 'PreToolUse', { tool, input: toolInput, id, verdict: verdictOf(callbacks, 'PreToolUse', tool, toolInput, input.cwd || callbacks.policy.cwd) });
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
    const verdict = verdictOf(callbacks, 'PreSkillShellCommand', 'Bash', toolInput, input.cwd || callbacks.policy.cwd);
    return settle(callbacks, answers, 'PreSkillShellCommand', { tool: input.tool_name, input: toolInput, id: input.tool_use_id, verdict });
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
  const takeTold = toldWordsTaker(callbacks.inbox, callbacks.step.owner);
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
