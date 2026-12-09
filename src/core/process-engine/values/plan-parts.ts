import type { SequenceFacts } from './sequence-progress.ts';

export const STEP_KINDS = ['routed-steps', 'agent-step', 'second-opinion', 'parallel-steps', 'decided-loop', 'checked-sequence', 'human-gate', 'task'] as const;

export type PartOptions = Readonly<Record<string, string | boolean>>;

const CONTEXT_MOMENTS = ['turn-start', 'fresh-session'] as const;

export type ContextMoment = (typeof CONTEXT_MOMENTS)[number];

export type ContextAttachment = {
  readonly key: string;
  readonly options: PartOptions;
  readonly steps: readonly string[];
  readonly moment: ContextMoment;
};

type ActionAnchor = { readonly kind: 'before-item'; readonly sequence: string; readonly item: string };

export type ActionAttachment = {
  readonly key: string;
  readonly options: PartOptions;
  readonly anchor: ActionAnchor;
  readonly when?: string;
};

export type ContextTraits = { readonly carriesPlanText: boolean };

export type PartKeys = {
  readonly context: Readonly<Record<string, ContextTraits>>;
  readonly actions: readonly string[];
};

export type ContextPart = { readonly title: string; readonly text: string; readonly origin: string };

export type PlaceFacts = {
  readonly subjectKey: string;
  readonly workingFolder: string;
  readonly branch: string | undefined;
  readonly indexDocument: string;
};

export type ActionReport = { readonly kind: 'done'; readonly line: string; readonly paths: readonly string[] } | { readonly kind: 'skipped' | 'failed'; readonly reason: string };

export type ActionFacts = { readonly facts: SequenceFacts; readonly options: PartOptions; readonly place: PlaceFacts };

export type SequenceEntry = { readonly kind: 'item'; readonly name: string } | { readonly kind: 'action'; readonly name: string; readonly action: ActionAttachment };
