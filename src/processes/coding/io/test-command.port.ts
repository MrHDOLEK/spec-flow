import type { TestVerdict } from '../values/index.ts';

export interface TestCommand {
  verdict(folder: string, signal: AbortSignal): Promise<TestVerdict>;
}
