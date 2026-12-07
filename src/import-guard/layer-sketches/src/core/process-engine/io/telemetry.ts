export type SpanParent = { readonly spanId: string };

export interface Telemetry {
  span<T>(name: string, parent: SpanParent | undefined, work: (span: SpanParent) => Promise<T>): Promise<T>;
  heartbeat(subjectKey: string): void;
}
