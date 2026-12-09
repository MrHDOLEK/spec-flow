import type { ProgressEvent } from '../values/index.ts';

export type ProgressSink = {
  event(progress: ProgressEvent): void;
  hold(): void;
  release(): void;
};
