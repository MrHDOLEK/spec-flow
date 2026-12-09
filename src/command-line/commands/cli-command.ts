import type { CommandShape } from '../../lib/command-help/index.ts';
import type { FlowParts } from '../start-up/index.ts';
import type { EngineResult } from '../../core/process-engine/api/index.ts';
import type { RunRequest } from '../../processes/spec-flow/api/index.ts';
import type { RunClaims } from '../start-up/index.ts';
import type { RunStore } from '../../processes/spec-flow/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';

export { UsageError } from '../../lib/command-help/index.ts';

export type CliDeps = {
  store(): RunStore;
  claims(): RunClaims;
  flow: FlowParts;
  runSpec(request: RunRequest): Promise<EngineResult>;
  serveSession(): Promise<number>;
  installMachine(options: { check: boolean }): Promise<boolean>;
  env: Record<string, string | undefined>;
  cwd: string;
  print(line: string): void;
  warn(line: string): void;
  redactor: Redactor;
};

export const TOOL_NAME = 'spec-run';

export const COMMAND_GROUPS = ['Run a spec', 'Inspect', 'Board and notes', 'Server and sessions', 'Set up'] as const;
export type CommandGroup = (typeof COMMAND_GROUPS)[number];

export type CliCommandSpec = CommandShape & { group: CommandGroup };

export type CliCommand = {
  spec: CliCommandSpec;
  run(args: string[], deps: CliDeps): Promise<number>;
};

export { EXIT } from '../views/index.ts';

export function isCliCommand(value: unknown): value is CliCommand {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<CliCommand>;
  return typeof candidate.spec === 'object' && candidate.spec !== null && typeof candidate.run === 'function';
}
