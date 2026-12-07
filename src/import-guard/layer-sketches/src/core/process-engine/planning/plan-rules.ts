import type { Describable } from '../descriptions/index.ts';
import type { StepKind } from '../values/index.ts';

export type PlanNode = { readonly name: string; readonly kind: StepKind; readonly children: readonly PlanNode[] };

export type LogicalPlan = { readonly nodes: readonly PlanNode[] };

export type PlanRefusal = { readonly kind: 'refused'; readonly rule: string; readonly reason: string };

export interface PlanRule extends Describable {
  readonly name: string;
  apply(plan: LogicalPlan): LogicalPlan | PlanRefusal;
}
