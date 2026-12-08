import type { CallVerdict, ToolCall } from '../values/index.ts';
import type { PermissionMode } from './permission-modes.ts';
import type { ToolCallRule } from './tool-call-rules.ts';

const UNLISTED: CallVerdict = { kind: 'ask', source: 'unlisted' };

const STRICTNESS: Record<CallVerdict['kind'], number> = { defer: 0, pass: 1, ask: 2, refuse: 3 };

function listedVerdict<Facts>(rules: readonly ToolCallRule<Facts>[], call: ToolCall, facts: Facts): CallVerdict {
  for (const rule of rules) {
    const verdict = rule.judge(call, facts);
    if (verdict !== undefined) return verdict;
  }
  return UNLISTED;
}

function unlisted(verdict: CallVerdict): boolean {
  return verdict.kind === 'ask' && verdict.source === 'unlisted';
}

function keptFloor(listed: CallVerdict, narrowed: CallVerdict): CallVerdict {
  if (narrowed.kind === 'defer') return unlisted(listed) ? narrowed : listed;
  return STRICTNESS[narrowed.kind] > STRICTNESS[listed.kind] ? narrowed : listed;
}

export function callDecision<Facts>(rules: readonly ToolCallRule<Facts>[], mode: PermissionMode, call: ToolCall, facts: Facts): CallVerdict {
  const listed = listedVerdict(rules, call, facts);
  return keptFloor(listed, mode.narrow(call, listed));
}
