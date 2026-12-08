import type { ActionAttachment, ContextAttachment, PartKeys, SequenceEntry } from '../values/index.ts';
import { type PlanRefusal, planRefusals } from './plan-checks.ts';
import { type CheckedSequenceNode, childrenOf, everyNode, type PlanNode, type PlanParts } from './plan-nodes.ts';

export type CheckedPlan = {
  readonly parts: PlanParts;
  readonly context: Readonly<Record<string, readonly ContextAttachment[]>>;
  readonly sequences: Readonly<Record<string, readonly SequenceEntry[]>>;
};

export type PlanResult = { readonly kind: 'checked'; readonly plan: CheckedPlan } | { readonly kind: 'refused'; readonly refusals: readonly PlanRefusal[] };

type PlanRule = { readonly name: string; apply(plan: CheckedPlan): CheckedPlan };

function agentStepsUnder(node: PlanNode): readonly string[] {
  if (node.kind === 'agent-step' || node.kind === 'second-opinion') return [node.name];
  return childrenOf(node).flatMap((child) => (child.kind === 'second-opinion' ? [] : agentStepsUnder(child)));
}

function withContext(context: Readonly<Record<string, readonly ContextAttachment[]>>, step: string, attachment: ContextAttachment): Readonly<Record<string, readonly ContextAttachment[]>> {
  return { ...context, [step]: [...(context[step] ?? []), attachment] };
}

const attachContext: PlanRule = {
  name: 'attach-context',
  apply(plan) {
    const nodes = everyNode(plan.parts.steps);
    let context = plan.context;
    for (const attachment of plan.parts.contexts) {
      const named = nodes.filter((node) => attachment.steps.includes(node.name));
      for (const step of new Set(named.flatMap(agentStepsUnder))) context = withContext(context, step, attachment);
    }
    return { ...plan, context };
  },
};

function entriesWith(entries: readonly SequenceEntry[], action: ActionAttachment): readonly SequenceEntry[] {
  const { item } = action.anchor;
  const at = entries.findIndex((entry) => entry.kind === 'item' && entry.name === item);
  if (at < 0) return entries;
  return [...entries.slice(0, at), { kind: 'action', name: action.key, action }, ...entries.slice(at)];
}

const attachActions: PlanRule = {
  name: 'attach-actions',
  apply(plan) {
    let sequences = plan.sequences;
    for (const action of plan.parts.actions) {
      const { sequence } = action.anchor;
      sequences = { ...sequences, [sequence]: entriesWith(sequences[sequence] ?? [], action) };
    }
    return { ...plan, sequences };
  },
};

const PLAN_RULES: readonly PlanRule[] = [attachContext, attachActions];

function writtenSequences(parts: PlanParts): Readonly<Record<string, readonly SequenceEntry[]>> {
  const sequences: Record<string, SequenceEntry[]> = {};
  const nodes = everyNode(parts.steps).filter((node): node is CheckedSequenceNode => node.kind === 'checked-sequence');
  for (const node of nodes) {
    const known = sequences[node.sequence] ?? [];
    const added = node.items.filter((name) => !known.some((entry) => entry.name === name));
    sequences[node.sequence] = [...known, ...added.map((name): SequenceEntry => ({ kind: 'item', name }))];
  }
  return sequences;
}

export function checkedPlan(parts: PlanParts, keys: PartKeys): PlanResult {
  const refusals = planRefusals(parts, keys);
  if (refusals.length > 0) return { kind: 'refused', refusals };
  const written: CheckedPlan = { parts, context: {}, sequences: writtenSequences(parts) };
  return { kind: 'checked', plan: PLAN_RULES.reduce((plan, rule) => rule.apply(plan), written) };
}
