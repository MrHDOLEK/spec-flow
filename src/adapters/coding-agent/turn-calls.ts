import type { CanUseTool, HookCallback, HookCallbackMatcher, HookEvent, HookInput, PermissionResult, SyncHookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import type { TurnHost } from '../../core/process-engine/io/index.ts';
import { CALL_NOT_ALLOWED, type CallMoment, type CallVerdict, callQuestion, humanAllows, type ToolCall } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { toolCallKindOf } from './tool-call-kinds.ts';

export type HandOffWatch = {
  refusal(tool: string): string | undefined;
  message(): string | undefined;
};

export type TurnCallsInput = {
  readonly host: TurnHost;
  readonly redactor: Redactor;
  readonly saw: (id: string | undefined) => void;
  readonly handOff?: HandOffWatch | undefined;
};

type Answer = 'allow' | 'deny';

const CALL_WAIT_SECONDS = 24 * 60 * 60;

function refusalText(reason: string): string {
  return `The run refused this call: ${reason}.`;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function toolCall(tool: string, input: Record<string, unknown>, moment: CallMoment): ToolCall {
  return { kind: toolCallKindOf(tool), name: tool, moment, input };
}

async function humanAnswer(input: TurnCallsInput, id: string, call: ToolCall): Promise<Answer> {
  const result = await input.host.askHuman([callQuestion(id, call, input.redactor)]);
  return humanAllows(result) ? 'allow' : 'deny';
}

function preToolUseOutput(decision: Answer, reason?: string): SyncHookJSONOutput {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      ...(reason === undefined ? {} : { permissionDecisionReason: reason }),
    },
  };
}

const NO_DECISION: SyncHookJSONOutput = {};

async function beforeCall(input: TurnCallsInput, verdict: CallVerdict, id: string, call: ToolCall): Promise<SyncHookJSONOutput> {
  if (verdict.kind === 'refuse') return preToolUseOutput('deny', refusalText(verdict.reason));
  if (verdict.kind === 'pass') return preToolUseOutput('allow');
  if (verdict.kind === 'defer') return NO_DECISION;
  const answer = await humanAnswer(input, id, call);
  return answer === 'allow' ? preToolUseOutput('allow') : preToolUseOutput('deny', CALL_NOT_ALLOWED);
}

function preToolUse(input: TurnCallsInput): HookCallback {
  return async (hook: HookInput, toolUseID) => {
    if (hook.hook_event_name !== 'PreToolUse') return {};
    const id = hook.tool_use_id ?? toolUseID;
    input.saw(id);
    const refused = input.handOff?.refusal(hook.tool_name);
    if (refused !== undefined) return preToolUseOutput('deny', refused);
    const call = toolCall(hook.tool_name, record(hook.tool_input), 'before-call');
    return beforeCall(input, await input.host.decideCall(call), id ?? '', call);
  };
}

function afterCall(input: TurnCallsInput, event: 'PostToolUse' | 'PostToolUseFailure'): HookCallback {
  return async (hook: HookInput) => {
    if (hook.hook_event_name !== event) return {};
    const message = input.handOff?.message();
    return message === undefined ? {} : { hookSpecificOutput: { hookEventName: event, additionalContext: message } };
  };
}

export function turnHooks(input: TurnCallsInput): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return {
    PreToolUse: [{ hooks: [preToolUse(input)], timeout: CALL_WAIT_SECONDS, onFailure: 'block' }],
    PostToolUse: [{ hooks: [afterCall(input, 'PostToolUse')] }],
    PostToolUseFailure: [{ hooks: [afterCall(input, 'PostToolUseFailure')] }],
  };
}

export function turnPermissions(input: TurnCallsInput): CanUseTool {
  return async (tool, toolInput, options): Promise<PermissionResult> => {
    const call = toolCall(tool, toolInput, 'runner-asks');
    const verdict = await input.host.decideCall(call);
    if (verdict.kind === 'refuse') return { behavior: 'deny', message: refusalText(verdict.reason) };
    const answer = verdict.kind === 'pass' ? 'allow' : await humanAnswer(input, options.toolUseID, call);
    return answer === 'allow' ? { behavior: 'allow', updatedInput: toolInput } : { behavior: 'deny', message: CALL_NOT_ALLOWED };
  };
}
