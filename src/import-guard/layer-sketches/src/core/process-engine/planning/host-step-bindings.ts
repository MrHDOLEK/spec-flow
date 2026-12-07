import type { HostStepPart, RunsInBranches } from '../operators/index.ts';
import type { StepEnd } from '../values/index.ts';

export type HostStepBinding =
  | { readonly id: string; readonly kind: 'single'; readonly part: HostStepPart }
  | { readonly id: string; readonly kind: 'repeat'; readonly until: (end: StepEnd) => boolean; readonly steps: readonly HostStepBinding[] }
  | { readonly id: string; readonly kind: 'lead' | 'per-item' | 'join'; readonly parts: RunsInBranches<unknown, unknown> };
