import type { ZodType } from 'zod';
import type { LivenessRow } from '../io/index.ts';
import type { EngineResult } from '../values/index.ts';


export type HostedBranch = { readonly name: string; readonly title: string };

export type HostedBranchEnd = { readonly name: string; readonly kind: 'ended' | 'suspended' | 'failed'; readonly reason?: string | undefined };

export type HostedLead = { readonly kind: 'ended'; readonly end: EngineResult } | { readonly kind: 'branches'; readonly branches: readonly HostedBranch[]; readonly concurrency: number };

export interface HostedExecution<Observation, Tracing> {
  begin(): Promise<EngineResult | undefined>;
  drive(lastStep: string): Promise<EngineResult>;
  lead(): Promise<HostedLead>;
  branch(item: HostedBranch, tracing: Tracing): Promise<HostedBranchEnd>;
  join(ends: readonly HostedBranchEnd[]): Promise<EngineResult | undefined>;
  end(result: EngineResult): Promise<EngineResult>;
  observe(observation: Observation): void;
  stopAgents(): void;
  liveness(): LivenessRow[];
}

export type HostedOpening<Observation, Tracing> = { readonly kind: 'opened'; readonly execution: HostedExecution<Observation, Tracing> } | { readonly kind: 'refused'; readonly message: string };

export type ExecutionHost<Request, Observation, Tracing> = {
  open(request: Request, hostKey: string): Promise<HostedOpening<Observation, Tracing>>;
};

export type HostedStepTable<Request> = {
  readonly requestSchema: ZodType<Request>;
  drives(stepId: string): boolean;
  subjectOf(request: Request): string;
};
