export type ProgressEvent = {
  at: Date;
  specId: string;
  actor: string;
  slice?: string;
  step: string;
  what: string;
};
