import type { CallFacts } from '#engine/values';
import type { RuleVerdict, ToolCallRule } from '#engine/rules';
import type { CallDecision } from '#processes/spec-flow/values';

export type ProfileRules = { floor: ToolCallRule<CallFacts>; lists: ToolCallRule<CallFacts> };

function ruleVerdict(decision: CallDecision): RuleVerdict | undefined {
  if (decision.kind === 'ask') return decision.source === 'unlisted' ? undefined : { kind: 'ask', source: 'rule' };
  return decision;
}

export function profileRules(decision: CallDecision): ProfileRules {
  const verdict = ruleVerdict(decision);
  return {
    floor: {
      name: 'profile floor',
      judge: () => (verdict?.kind === 'pass' ? undefined : verdict),
      describe: () => ({ title: 'profile floor', lines: ['the refusals and the rules.ask list of the profile, before every other rule'], parts: [] }),
    },
    lists: {
      name: 'profile rules',
      judge: () => verdict,
      describe: () => ({ title: 'profile rules', lines: ['the allow, ask and deny lists of the profile, its paths and its commit rules'], parts: [] }),
    },
  };
}
