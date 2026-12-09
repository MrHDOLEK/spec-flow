import { describe, expect, it } from 'vitest';
import type { CallVerdict, ToolCall } from '../values/index.ts';
import { callDecision } from './call-decision.ts';
import { nextMode, type PermissionMode } from './permission-modes.ts';
import type { RuleVerdict, ToolCallRule } from './tool-call-rules.ts';

const CALL: ToolCall = { kind: 'write', name: 'Edit', moment: 'before-call', input: {} };

const REFUSE: CallVerdict = { kind: 'refuse', reason: 'never here' };
const RULE_ASK: CallVerdict = { kind: 'ask', source: 'rule' };
const UNLISTED_ASK: CallVerdict = { kind: 'ask', source: 'unlisted' };
const PASS: CallVerdict = { kind: 'pass' };
const DEFER: CallVerdict = { kind: 'defer' };

function fixedRule(name: string, verdict: RuleVerdict | undefined): ToolCallRule<null> {
  return { name, judge: () => verdict, describe: () => ({ title: name, lines: [], parts: [] }) };
}

function narrowingMode(name: string, narrowed: (verdict: CallVerdict) => CallVerdict, rank = 0, refusedUid?: number): PermissionMode {
  return {
    name,
    rank,
    launch: 'ask-each',
    userLayerOnly: false,
    narrow: (_call, verdict) => narrowed(verdict),
    refusal: (machine) => (machine.uid === refusedUid ? `${name} is refused here` : undefined),
    describe: () => ({ title: name, lines: [], parts: [] }),
  };
}

const KEEPS = narrowingMode('keeps', (verdict) => verdict);

describe('call decision', () => {
  it('the first rule with an opinion decides, and a call that no rule decides is an unlisted ask', () => {
    const rules = [fixedRule('silent', undefined), fixedRule('passes', { kind: 'pass' }), fixedRule('refuses', { kind: 'refuse', reason: 'late' })];

    const decided = callDecision(rules, KEEPS, CALL, null);
    const undecided = callDecision([fixedRule('silent', undefined)], KEEPS, CALL, null);

    expect([decided, undecided]).toEqual([PASS, UNLISTED_ASK]);
  });

  it.each([
    { listed: REFUSE, narrowed: PASS, kept: REFUSE },
    { listed: REFUSE, narrowed: DEFER, kept: REFUSE },
    { listed: RULE_ASK, narrowed: PASS, kept: RULE_ASK },
    { listed: RULE_ASK, narrowed: DEFER, kept: RULE_ASK },
    { listed: UNLISTED_ASK, narrowed: DEFER, kept: DEFER },
    { listed: UNLISTED_ASK, narrowed: PASS, kept: UNLISTED_ASK },
    { listed: PASS, narrowed: DEFER, kept: PASS },
    { listed: PASS, narrowed: RULE_ASK, kept: RULE_ASK },
    { listed: PASS, narrowed: REFUSE, kept: REFUSE },
  ])('a mode that turns $listed.kind into $narrowed.kind leaves $kept.kind', ({ listed, narrowed, kept }) => {
    const rule = fixedRule('fixed', listed.kind === 'ask' && listed.source === 'unlisted' ? undefined : (listed as RuleVerdict));
    const mode = narrowingMode('narrows', () => narrowed);

    const verdict = callDecision([rule], mode, CALL, null);

    expect(verdict).toEqual(kept);
  });

  it('the next mode goes up by rank to the highest, and wraps to the lowest past it or at a mode this machine refuses', () => {
    const modes = [narrowingMode('third', (verdict) => verdict, 3, 0), narrowingMode('first', (verdict) => verdict, 1), narrowingMode('second', (verdict) => verdict, 2)];

    const cycle = [
      nextMode(modes, 'first', 'second', { uid: 501 }),
      nextMode(modes, 'second', 'second', { uid: 501 }),
      nextMode(modes, 'second', 'third', { uid: 501 }),
      nextMode(modes, 'second', 'third', { uid: 0 }),
    ];

    expect(cycle).toEqual(['second', 'first', 'third', 'first']);
  });
});
