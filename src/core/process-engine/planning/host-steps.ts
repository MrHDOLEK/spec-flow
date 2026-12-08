import type { PlanNode } from './plan-nodes.ts';

const CLAIM_HOST_STEP = 'claim';

export type HostStep =
  | { readonly kind: 'single'; readonly id: string }
  | { readonly kind: 'per-item'; readonly id: string }
  | { readonly kind: 'repeat'; readonly id: string; readonly until: string; readonly steps: readonly HostStep[] };

function cut(node: PlanNode): readonly HostStep[] {
  if (node.kind === 'routed-steps') return node.steps.flatMap(cut);
  if (node.kind !== 'parallel-steps') return [{ kind: 'single', id: node.name }];
  const { lead, branch, join, until } = node.hostSteps;
  return [{ kind: 'repeat', id: node.name, until, steps: [{ kind: 'single', id: lead }, { kind: 'per-item', id: branch }, { kind: 'single', id: join }] }];
}

export function hostSteps(steps: readonly PlanNode[]): readonly HostStep[] {
  return [{ kind: 'single', id: CLAIM_HOST_STEP }, ...steps.flatMap(cut)];
}
