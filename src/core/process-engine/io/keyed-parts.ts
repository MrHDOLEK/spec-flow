import type { PostActionFactory } from './post-action.port.ts';
import type { StepContextSource } from './step-context-source.port.ts';

export type KeyedParts = {
  readonly contextSources: Readonly<Record<string, StepContextSource>>;
  readonly postActions: Readonly<Record<string, PostActionFactory>>;
};

export const NO_KEYED_PARTS: KeyedParts = { contextSources: {}, postActions: {} };
