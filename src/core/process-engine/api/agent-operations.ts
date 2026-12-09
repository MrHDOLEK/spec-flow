import type { ZodRawShape } from 'zod';

export type AgentOperation = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ZodRawShape;
  call(args: Readonly<Record<string, unknown>>): Promise<string>;
};

export type AgentOperations = {
  readonly name: string;
  readonly version: string;
  readonly instructions: string;
  readonly byProcess: ReadonlyMap<string, readonly AgentOperation[]>;
};
