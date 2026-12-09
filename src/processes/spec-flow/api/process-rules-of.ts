import { answerPolicyNamed, checkedDefinition, type KeyedParts, partKeysOf, type ProcessDefinition } from '../../../core/process-engine/api/index.ts';
import type { SpecPlace, SpecTraits } from '../values/index.ts';
import type { ProcessRules } from '../operators/index.ts';

export function processRulesOf(definition: ProcessDefinition<SpecPlace, SpecTraits>, keyedParts: KeyedParts): ProcessRules {
  const checked = checkedDefinition(definition, partKeysOf(keyedParts));
  return {
    permissions: definition.permissions,
    plan: checked.kind === 'checked' ? checked.plan : undefined,
    keyedParts,
    answerPolicy: (name) => {
      const chosen = answerPolicyNamed(definition, name);
      if (chosen.kind === 'refused') throw new Error(chosen.reason);
      return chosen.policy;
    },
  };
}
