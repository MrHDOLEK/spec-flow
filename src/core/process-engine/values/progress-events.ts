export type ProgressEvent = {
  at: Date;
  subject: string;
  stage: string;
  lane?: string;
  step: string;
  what: string;
};
