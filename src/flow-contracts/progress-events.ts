export type ProgressEvent = {
  at: Date;
  specId: string;
  actor: string;
  slice?: string;
  step: string;
  what: string;
};

export type ProgressSink = {
  event(progress: ProgressEvent): void;
  hold(): void;
  release(): void;
};
