import { checkedPlan, describedText, explainPlan, type HostStep, hostSteps, type PlanParts, type PlanResult } from '../planning/index.ts';
import type { KeyedParts } from '../io/index.ts';
import type { PartKeys } from '../values/index.ts';

export function partKeysOf(parts: KeyedParts): PartKeys {
  return {
    context: Object.fromEntries(Object.entries(parts.contextSources).map(([key, source]) => [key, source.traits])),
    actions: Object.keys(parts.postActions),
  };
}

export function checkedDefinition(definition: PlanParts, keys: PartKeys): PlanResult {
  return checkedPlan(definition, keys);
}

export function physicalPlan(definition: PlanParts): readonly HostStep[] {
  return hostSteps(definition.steps);
}

export function explainedLines(definition: PlanParts, keys: PartKeys, subject: string): readonly string[] {
  return describedText(explainPlan(definition, keys, subject));
}
