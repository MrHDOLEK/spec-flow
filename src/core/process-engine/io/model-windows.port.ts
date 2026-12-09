export interface ModelWindows {
  window(model: string): number | undefined;
  record(model: string, tokens: number): void;
}
