import type { ActionAttachment, ContextAttachment } from '../values/index.ts';

export type AgentStepNode = { readonly kind: 'agent-step'; readonly name: string; readonly brief: string; readonly runner: string };

export type SecondOpinionNode = { readonly kind: 'second-opinion'; readonly name: string; readonly of: string; readonly runner: string };

export type HumanGateNode = { readonly kind: 'human-gate'; readonly name: string; readonly request: string };

export type TaskNode = { readonly kind: 'task'; readonly name: string; readonly work: string };

export type DecidedLoopNode = { readonly kind: 'decided-loop'; readonly name: string; readonly branches: readonly PlanNode[] };

export type RoutedStepsNode = { readonly kind: 'routed-steps'; readonly name: string; readonly steps: readonly PlanNode[] };

export type BranchHostSteps = { readonly lead: string; readonly branch: string; readonly join: string; readonly until: string };

export type ParallelStepsNode = { readonly kind: 'parallel-steps'; readonly name: string; readonly hostSteps: BranchHostSteps; readonly branches: readonly PlanNode[] };

export type CheckedSequenceNode = {
  readonly kind: 'checked-sequence';
  readonly name: string;
  readonly sequence: string;
  readonly items: readonly string[];
  readonly pivot: string | undefined;
  readonly facts: readonly string[];
};

export type PlanNode = AgentStepNode | SecondOpinionNode | HumanGateNode | TaskNode | DecidedLoopNode | RoutedStepsNode | ParallelStepsNode | CheckedSequenceNode;

export type Named = { readonly name: string };

export type PlanParts = {
  readonly name: string;
  readonly steps: readonly PlanNode[];
  readonly contexts: readonly ContextAttachment[];
  readonly actions: readonly ActionAttachment[];
  readonly rules: readonly Named[];
  readonly permissions: readonly Named[];
  readonly answers: readonly Named[];
  readonly guards: readonly Named[];
};

export function childrenOf(node: PlanNode): readonly PlanNode[] {
  if (node.kind === 'routed-steps') return node.steps;
  if (node.kind === 'decided-loop' || node.kind === 'parallel-steps') return node.branches;
  return [];
}

export function everyNode(nodes: readonly PlanNode[]): readonly PlanNode[] {
  return nodes.flatMap((node) => [node, ...everyNode(childrenOf(node))]);
}
