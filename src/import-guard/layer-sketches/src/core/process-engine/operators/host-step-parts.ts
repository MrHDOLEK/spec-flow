import type { BranchLead, StepEnd } from '../values/index.ts';
import type { StepScope } from './step-scope.ts';

export type HostStepPart = { readonly run: (scope: StepScope<unknown>, signal: AbortSignal) => Promise<StepEnd> };

export interface RunsInBranches<Item, Result> {
  lead(scope: StepScope<unknown>, signal: AbortSignal): Promise<BranchLead<Item>>;
  branch(item: Item, scope: StepScope<unknown>, signal: AbortSignal): Promise<Result>;
  join(results: readonly Result[], scope: StepScope<unknown>, signal: AbortSignal): Promise<StepEnd>;
}
