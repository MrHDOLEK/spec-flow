import { type ActionAttachment, type ContextAttachment, type PartKeys, STEP_KINDS } from '../values/index.ts';
import { type CheckedSequenceNode, everyNode, type PlanNode, type PlanParts } from './plan-nodes.ts';

export type PlanRefusal = { readonly rule: string; readonly reason: string };

type PlanCheck = (parts: PlanParts, keys: PartKeys) => readonly PlanRefusal[];

const KNOWN_KINDS: ReadonlySet<string> = new Set(STEP_KINDS);

function refusal(rule: string, reason: string): PlanRefusal {
  return { rule, reason };
}

function sequencesOf(parts: PlanParts): readonly CheckedSequenceNode[] {
  return everyNode(parts.steps).filter((node): node is CheckedSequenceNode => node.kind === 'checked-sequence');
}

function namesTwice(nodes: readonly PlanNode[]): readonly string[] {
  const names = nodes.map((node) => node.name);
  return [...new Set(names.filter((name, at) => names.indexOf(name) !== at))];
}

const closedKinds: PlanCheck = (parts) =>
  everyNode(parts.steps)
    .filter((node) => !KNOWN_KINDS.has(node.kind))
    .map((node) => refusal('closed-kinds', `${node.name} has the kind ${String(node.kind)}, which is no step kind`));

const uniqueNames: PlanCheck = (parts) => namesTwice(everyNode(parts.steps)).map((name) => refusal('unique-names', `the step name ${name} is used twice`));

function contextRefusals(context: ContextAttachment, parts: PlanParts, keys: PartKeys): readonly PlanRefusal[] {
  const traits = keys.context[context.key];
  if (!traits) return [refusal('known-keys', `no context source has the key ${context.key}`)];
  const nodes = everyNode(parts.steps);
  return context.steps.flatMap((name) => {
    const node = nodes.find((candidate) => candidate.name === name);
    if (!node) return [refusal('named-steps', `the context source ${context.key} names the step ${name}, which the plan does not hold`)];
    if (node.kind === 'second-opinion' && traits.carriesPlanText) {
      return [refusal('no-plan-text-to-reviewers', `the context source ${context.key} carries plan text, so it never goes to the second opinion ${name}`)];
    }
    return [];
  });
}

const knownContexts: PlanCheck = (parts, keys) => parts.contexts.flatMap((context) => contextRefusals(context, parts, keys));

function actionRefusals(action: ActionAttachment, parts: PlanParts, keys: PartKeys): readonly PlanRefusal[] {
  if (!keys.actions.includes(action.key)) return [refusal('known-keys', `no post action has the key ${action.key}`)];
  const { anchor } = action;
  const sequence = sequencesOf(parts).filter((node) => node.sequence === anchor.sequence);
  if (sequence.length === 0) return [refusal('known-items', `the post action ${action.key} names the sequence ${anchor.sequence}, which the plan does not hold`)];
  if (!sequence.some((node) => node.items.includes(anchor.item))) {
    return [refusal('known-items', `the post action ${action.key} names the item ${anchor.item}, which the sequence ${anchor.sequence} does not hold`)];
  }
  if (action.when !== undefined && !sequence.some((node) => node.facts.includes(action.when ?? ''))) {
    return [refusal('declared-facts', `the post action ${action.key} names the fact ${action.when}, which the sequence ${anchor.sequence} does not declare`)];
  }
  return [];
}

const knownActions: PlanCheck = (parts, keys) => parts.actions.flatMap((action) => actionRefusals(action, parts, keys));

const PLAN_CHECKS: readonly PlanCheck[] = [closedKinds, uniqueNames, knownContexts, knownActions];

export function planRefusals(parts: PlanParts, keys: PartKeys): readonly PlanRefusal[] {
  return PLAN_CHECKS.flatMap((check) => check(parts, keys));
}
