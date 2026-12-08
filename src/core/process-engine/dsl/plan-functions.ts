import { ProcessComposer } from '../api/index.ts';
import type {
  AgentStepNode,
  BranchHostSteps,
  CheckedSequenceNode,
  DecidedLoopNode,
  HumanGateNode,
  ParallelStepsNode,
  PlanNode,
  RoutedStepsNode,
  SecondOpinionNode,
  TaskNode,
} from '../planning/index.ts';
import type { ActionAttachment, ContextAttachment, ContextMoment, PartOptions } from '../values/index.ts';

export function processNamed<Place, Traits>(name: string): ProcessComposer<Place, Traits> {
  return ProcessComposer.named<Place, Traits>(name);
}

export function routedSteps(name: string, steps: readonly PlanNode[]): RoutedStepsNode {
  return { kind: 'routed-steps', name, steps };
}

export function agentStep(name: string, parts: { readonly brief: string; readonly runner: string }): AgentStepNode {
  return { kind: 'agent-step', name, ...parts };
}

export function secondOpinion(name: string, parts: { readonly of: string; readonly runner: string }): SecondOpinionNode {
  return { kind: 'second-opinion', name, ...parts };
}

export function humanGate(name: string, request: string): HumanGateNode {
  return { kind: 'human-gate', name, request };
}

export function task(name: string, work: string): TaskNode {
  return { kind: 'task', name, work };
}

export function decidedLoop(name: string, branches: readonly PlanNode[]): DecidedLoopNode {
  return { kind: 'decided-loop', name, branches };
}

export function parallel(name: string, hostSteps: BranchHostSteps, branches: readonly PlanNode[]): ParallelStepsNode {
  return { kind: 'parallel-steps', name, hostSteps, branches };
}

type SequenceParts = { readonly sequence: string; readonly items: readonly string[]; readonly pivot?: string; readonly facts?: readonly string[] };

export function checkedSequence(name: string, parts: SequenceParts): CheckedSequenceNode {
  return { kind: 'checked-sequence', name, sequence: parts.sequence, items: parts.items, pivot: parts.pivot, facts: parts.facts ?? [] };
}

type ContextPlace = { readonly steps: readonly string[]; readonly moment?: ContextMoment };

export function contextFrom(key: string, options: PartOptions, place: ContextPlace): ContextAttachment {
  return { key, options, steps: place.steps, moment: place.moment ?? 'turn-start' };
}

export function beforeItem(sequence: string, item: string, key: string, options: PartOptions): ActionAttachment {
  return { key, options, anchor: { kind: 'before-item', sequence, item } };
}

export function when(fact: string, action: ActionAttachment): ActionAttachment {
  return { ...action, when: fact };
}
