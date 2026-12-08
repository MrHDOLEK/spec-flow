import { checkedPlan, describedText, explainPlan, type HostStep, hostSteps, type PlanParts, type PlanResult } from '../planning/index.ts';
import type { PostActionFactory, StepContextSource } from '../io/index.ts';
import type { PartKeys } from '../values/index.ts';

export type KeyedParts = {
  readonly contextSources: Readonly<Record<string, StepContextSource>>;
  readonly postActions: Readonly<Record<string, PostActionFactory>>;
};

export const NO_KEYED_PARTS: KeyedParts = { contextSources: {}, postActions: {} };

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
