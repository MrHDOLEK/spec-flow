import type { Describable } from '../descriptions/index.ts';
import type { GuardVerdict, OpeningFacts } from '../values/index.ts';

export interface Guard<Facts> extends Describable {
  readonly name: string;
  check(facts: Facts): GuardVerdict;
}

const PASS: GuardVerdict = { kind: 'pass' };

export const agentAnswersOffDefaultBranch: Guard<OpeningFacts> = {
  name: 'agent answers off the default branch',
  check: ({ agentsAnswer, branch }) =>
    agentsAnswer && branch.onDefault ? { kind: 'refuse', reason: `agents answer only off the default branch: ${branch.branch} is the default branch` } : PASS,
  describe: () => ({ title: 'agent answers off the default branch', lines: ['an answer policy where agents answer never opens on the default branch'], parts: [] }),
};

export function firstRefusal<Facts>(guards: readonly Guard<Facts>[], facts: Facts): string | undefined {
  for (const guard of guards) {
    const verdict = guard.check(facts);
    if (verdict.kind === 'refuse') return verdict.reason;
  }
  return undefined;
}
