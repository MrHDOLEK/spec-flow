export interface ProgressSink {
  line(text: string): void;
}

export type ProgressSinkFactory = (subjectKey: string) => ProgressSink;
