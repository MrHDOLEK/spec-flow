export type StepKind =
  | 'routed-steps'
  | 'agent-step'
  | 'second-opinion'
  | 'parallel-steps'
  | 'decided-loop'
  | 'checked-sequence'
  | 'human-gate'
  | 'task';

export type Stop = { readonly name: string; readonly scope: 'step' | 'execution'; readonly detail: string };

export type StepEnd =
  | { readonly kind: 'continue' }
  | { readonly kind: 'reroute'; readonly line: string }
  | { readonly kind: 'parked'; readonly session: string; readonly requests: readonly string[] }
  | { readonly kind: 'suspended'; readonly stops: readonly Stop[] }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'ended' };

export type TaskEnd =
  | { readonly kind: 'passed'; readonly line: string }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'stopped'; readonly stop: string };

export type BranchLead<Item> =
  | { readonly kind: 'branches'; readonly items: readonly Item[]; readonly concurrency: number }
  | { readonly kind: 'ended'; readonly end: StepEnd };
