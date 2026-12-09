import { callDecision, type PermissionMode, type ToolCallRule } from '#engine/rules';
import type { CallFacts, CallVerdict, ToolCall, ToolCallKind } from '#engine/values';
import { RESEARCH_ASK_LINES, RESEARCH_ASK_MODE, RESEARCH_CALLS_LINES, RESEARCH_CALLS_RULE } from '../values/index.ts';

const REFUSED_KINDS: readonly ToolCallKind[] = ['write', 'shell'];

const PASSED_KINDS: readonly ToolCallKind[] = ['agent-tool'];

const LAUNCH_JUDGED_KINDS: readonly ToolCallKind[] = ['read'];

const LAUNCH_JUDGES: CallVerdict = { kind: 'defer' };

export const researchCalls: ToolCallRule<CallFacts> = {
  name: RESEARCH_CALLS_RULE,
  judge: (call) => {
    if (REFUSED_KINDS.includes(call.kind)) return { kind: 'refuse', reason: `research refuses a ${call.kind} call` };
    if (PASSED_KINDS.includes(call.kind)) return { kind: 'pass' };
    return undefined;
  },
  describe: () => ({ title: RESEARCH_CALLS_RULE, lines: RESEARCH_CALLS_LINES, parts: [] }),
};

export const researchAskMode: PermissionMode = {
  name: RESEARCH_ASK_MODE,
  rank: 1,
  launch: 'ask-each',
  userLayerOnly: false,
  narrow: (_call, verdict) => verdict,
  refusal: () => undefined,
  describe: () => ({ title: RESEARCH_ASK_MODE, lines: RESEARCH_ASK_LINES, parts: [] }),
};

export function researchHostVerdict(rules: readonly ToolCallRule<CallFacts>[], mode: PermissionMode, call: ToolCall, facts: CallFacts): CallVerdict {
  if (LAUNCH_JUDGED_KINDS.includes(call.kind)) return LAUNCH_JUDGES;
  return callDecision(rules, mode, call, facts);
}
