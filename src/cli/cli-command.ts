import type { FlowParts } from '../flow-contracts/flow-parts.ts';
import type { EngineResult } from '../mastra/workflows/run-engine.ts';
import type { RunRequest } from '../mastra/workflows/run-session.ts';
import type { RunStore } from '../mastra/workflows/run-store.ts';

export type CliDeps = {
  store(): RunStore;
  flow: FlowParts;
  runSpec(request: RunRequest): Promise<EngineResult>;
  serveSession(): Promise<number>;
  env: Record<string, string | undefined>;
  cwd: string;
  print(line: string): void;
  warn(line: string): void;
};

export type CliCommand = {
  usage: string[];
  run(args: string[], deps: CliDeps): Promise<number>;
};

export const EXIT = { done: 0, failed: 1, usage: 2, suspended: 3 } as const;

export class UsageError extends Error {}

export function isCliCommand(value: unknown): value is CliCommand {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<CliCommand>;
  return Array.isArray(candidate.usage) && typeof candidate.run === 'function';
}
