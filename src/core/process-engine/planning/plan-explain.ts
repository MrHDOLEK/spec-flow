import type { Description } from '../descriptions/index.ts';
import type { ActionAttachment, ContextAttachment, PartKeys, SequenceEntry } from '../values/index.ts';
import { type CheckedPlan, checkedPlan } from './checked-plan.ts';
import { type HostStep, hostSteps } from './host-steps.ts';
import { childrenOf, type PlanNode, type PlanParts } from './plan-nodes.ts';

const PLAN_VIEWS = { written: 'As written', checked: 'As checked', host: 'Host steps' } as const;

const NONE = 'none';

function described(title: string, lines: readonly string[], parts: readonly Description[] = []): Description {
  return { title, lines, parts };
}

function nodeTitle(node: PlanNode): string {
  return `${node.kind} ${node.name}`;
}

function contextLine(context: ContextAttachment): string {
  return `context ${context.key} on ${context.steps.join(', ')} at ${context.moment}`;
}

function anchorText(action: ActionAttachment): string {
  const when = action.when === undefined ? '' : ` when ${action.when}`;
  return `before ${action.anchor.sequence} item ${action.anchor.item}${when}`;
}

function actionLine(action: ActionAttachment): string {
  return `post action ${action.key} ${anchorText(action)}`;
}

function writtenNode(node: PlanNode): Description {
  const lines = node.kind === 'checked-sequence' ? [`items: ${node.items.join(' · ')}`, `facts: ${node.facts.join(', ') || NONE}`] : [];
  return described(nodeTitle(node), lines, childrenOf(node).map(writtenNode));
}

function writtenView(parts: PlanParts): Description {
  const lines = [...parts.contexts.map(contextLine), ...parts.actions.map(actionLine)];
  return described(PLAN_VIEWS.written, lines, parts.steps.map(writtenNode));
}

function entryText(entry: SequenceEntry): string {
  return entry.kind === 'item' ? entry.name : `[${entry.name} ${anchorText(entry.action)}]`;
}

function checkedLines(node: PlanNode, plan: CheckedPlan): readonly string[] {
  if (node.kind === 'agent-step' || node.kind === 'second-opinion') {
    const keys = (plan.context[node.name] ?? []).map((context) => `${context.key} at ${context.moment}`);
    return [`context: ${keys.join(', ') || NONE}`];
  }
  if (node.kind !== 'checked-sequence') return [];
  const entries = plan.sequences[node.sequence] ?? [];
  const first = entries.findIndex((entry) => entry.kind === 'item' && entry.name === node.items[0]);
  const last = entries.findIndex((entry) => entry.kind === 'item' && entry.name === node.items[node.items.length - 1]);
  const shown = first < 0 || last < 0 ? [] : entries.slice(first, last + 1);
  const pivot = node.pivot === undefined ? [] : [`pivot: ${node.pivot}`];
  return [`items: ${shown.map(entryText).join(' · ')}`, ...pivot];
}

function checkedNode(node: PlanNode, plan: CheckedPlan): Description {
  return described(nodeTitle(node), checkedLines(node, plan), childrenOf(node).map((child) => checkedNode(child, plan)));
}

function namesLine(label: string, named: readonly { readonly name: string }[]): string {
  return `${label}: ${named.map((part) => part.name).join(', ') || NONE}`;
}

function checkedView(parts: PlanParts, keys: PartKeys): Description {
  const result = checkedPlan(parts, keys);
  if (result.kind === 'refused') return described(PLAN_VIEWS.checked, result.refusals.map((refusal) => `refused by ${refusal.rule}: ${refusal.reason}`));
  const { plan } = result;
  const lines = [
    namesLine('answer policies', parts.answers),
    namesLine('permission modes', parts.permissions),
    `tool-call rules: ${parts.rules.length}`,
    namesLine('guards before the execution', parts.guards),
  ];
  return described(PLAN_VIEWS.checked, lines, parts.steps.map((node) => checkedNode(node, plan)));
}

function hostLine(step: HostStep): string {
  if (step.kind === 'single') return step.id;
  if (step.kind === 'per-item') return `${step.id} per item`;
  return `${step.id} (${step.steps.map(hostLine).join(', ')}) until ${step.until}`;
}

function hostView(parts: PlanParts): Description {
  return described(PLAN_VIEWS.host, hostSteps(parts.steps).map(hostLine));
}

export function explainPlan(parts: PlanParts, keys: PartKeys, subject: string): Description {
  return described(`Process ${parts.name} for ${subject}`, [], [writtenView(parts), checkedView(parts, keys), hostView(parts)]);
}

function indentedLines(description: Description, depth: number): readonly string[] {
  const indent = '  '.repeat(depth);
  return [`${indent}${description.title}`, ...description.lines.map((line) => `${indent}  ${line}`), ...description.parts.flatMap((part) => indentedLines(part, depth + 1))];
}

export function describedText(description: Description): readonly string[] {
  return indentedLines(description, 0);
}
