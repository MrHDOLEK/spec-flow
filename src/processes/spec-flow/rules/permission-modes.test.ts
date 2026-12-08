import { describe, expect, it } from 'vitest';
import { callDecision, type RuleVerdict, type ToolCallRule } from '../../../core/process-engine/rules/index.ts';
import type { CallFacts, CallMoment, CallVerdict } from '../../../core/process-engine/values/index.ts';
import { BOUNDARY_AS_ROOT } from '../values/index.ts';
import { askMode } from './ask.mode.ts';
import { autoMode } from './auto.mode.ts';
import { boundaryMode } from './boundary.mode.ts';

const FACTS: CallFacts = { cwd: '/repo' };

const LISTED: Record<string, RuleVerdict | undefined> = {
  refuse: { kind: 'refuse', reason: 'a secret file' },
  'rule ask': { kind: 'ask', source: 'rule' },
  pass: { kind: 'pass' },
  unlisted: undefined,
};

const KEPT: Record<string, CallVerdict> = {
  refuse: { kind: 'refuse', reason: 'a secret file' },
  'rule ask': { kind: 'ask', source: 'rule' },
  pass: { kind: 'pass' },
  unlisted: { kind: 'ask', source: 'unlisted' },
};

const DEFER: CallVerdict = { kind: 'defer' };

function listedAs(verdict: RuleVerdict | undefined): ToolCallRule<CallFacts> {
  return { name: 'listed', judge: () => verdict, describe: () => ({ title: 'listed', lines: [], parts: [] }) };
}

const TABLE: { mode: typeof askMode; moment: CallMoment; listed: string; verdict: CallVerdict }[] = [
  ...[askMode, autoMode, boundaryMode].flatMap((mode) =>
    (['before-call', 'runner-asks'] as const).flatMap((moment) =>
      ['refuse', 'rule ask', 'pass'].map((listed) => ({ mode, moment, listed, verdict: KEPT[listed] as CallVerdict })),
    ),
  ),
  { mode: askMode, moment: 'before-call', listed: 'unlisted', verdict: KEPT.unlisted as CallVerdict },
  { mode: askMode, moment: 'runner-asks', listed: 'unlisted', verdict: KEPT.unlisted as CallVerdict },
  { mode: autoMode, moment: 'before-call', listed: 'unlisted', verdict: DEFER },
  { mode: autoMode, moment: 'runner-asks', listed: 'unlisted', verdict: KEPT.unlisted as CallVerdict },
  { mode: boundaryMode, moment: 'before-call', listed: 'unlisted', verdict: DEFER },
  { mode: boundaryMode, moment: 'runner-asks', listed: 'unlisted', verdict: DEFER },
];

describe('call decision', () => {
  it.each(TABLE)('$mode.name at $moment keeps a $listed verdict as $verdict.kind', ({ mode, moment, listed, verdict }) => {
    const call = { kind: 'shell' as const, name: 'Bash', moment, input: { command: 'make' } };

    const decided = callDecision([listedAs(LISTED[listed])], mode, call, FACTS);

    expect(decided).toEqual(verdict);
  });

  it('boundary refuses to start as root, and the lower modes start anywhere', () => {
    const refusals = [askMode, autoMode, boundaryMode].map((mode) => mode.refusal({ uid: 0 }));

    expect(refusals).toEqual([undefined, undefined, BOUNDARY_AS_ROOT]);
  });
});
