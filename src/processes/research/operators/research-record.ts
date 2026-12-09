import type { DeepReadonly, StateEvent } from '#engine/values';
import type { ResearchExecution } from '../values/index.ts';

export type ResearchRecord = {
  readonly state: DeepReadonly<ResearchExecution>;
  apply(event: StateEvent<ResearchExecution>): void;
  save(): Promise<void>;
};
