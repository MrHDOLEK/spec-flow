import type { StepEnd } from './step-ends.ts';

export type ExecutionPlaceFacts = {
  readonly subjectKey: string;
  readonly workingFolder: string;
  readonly branch: string | undefined;
};

export type ExecutionEndFacts = { readonly subjectKey: string; readonly end: StepEnd };

export type ExecutionEvent = { readonly kind: string; readonly at: string };
