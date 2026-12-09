import type { Mastra } from '@mastra/core';
import type { TracingContext } from '@mastra/core/observability';
import { createStep, createWorkflow, type DefaultEngineType, type Step } from '@mastra/core/workflows';
import { z } from 'zod';
import { errorText } from '../../lib/error-text/index.ts';
import type { LivenessRow } from '../../core/process-engine/io/index.ts';
import type { EngineResult, ExecutionHost, HostedExecution, HostedStepTable, HostStep } from '../../core/process-engine/api/index.ts';
import { type CollectedWorkflow, startInSubjectTrace } from '../trace-export/index.ts';

const WORKFLOW_ID = 'specRun';

const CLAIM_STEP_ID = 'claim';

const resultSchema = z.object({
  status: z.enum(['success', 'continue', 'suspended', 'failed', 'refused']),
  stop: z.string().optional(),
  detail: z.string().optional(),
  message: z.string().optional(),
  reason: z.string().optional(),
});

type WorkflowResult = z.infer<typeof resultSchema>;

const roundSchema = resultSchema.extend({ specId: z.string(), runKey: z.string(), developerBehind: z.boolean().optional() });

type Round = z.infer<typeof roundSchema>;

const branchItemSchema = z.object({ specId: z.string(), runKey: z.string(), name: z.string(), title: z.string(), concurrency: z.number() });

type BranchItem = z.infer<typeof branchItemSchema>;

const branchEndSchema = z.object({
  specId: z.string(),
  slice: z.string(),
  kind: z.enum(['ended', 'suspended', 'failed']),
  reason: z.string().optional(),
});

type RoundStep = Step<string, unknown, Round, Round, unknown, unknown, DefaultEngineType>;

type RoundHostSteps = { readonly id: string; readonly lead: string; readonly branch: string; readonly join: string };

export type HostObservation = { readonly mastra: Mastra; readonly tracingContext: StepTracing };

type StepTracing = TracingContext | undefined;

type HostedRequest = Readonly<Record<string, unknown>>;

type TracedRequest = Parameters<typeof startInSubjectTrace>[1];

export type WorkflowHost = ExecutionHost<HostedRequest, HostObservation, StepTracing>;

type OpenExecution = HostedExecution<HostObservation, StepTracing>;

const openExecutions = new Map<string, OpenExecution>();
const leadResults = new Map<string, EngineResult>();
let hostSource: (() => Promise<WorkflowHost>) | undefined;

export function useHost(source: () => Promise<WorkflowHost>): void {
  hostSource = source;
}

function openLiveness(): LivenessRow[] {
  return [...openExecutions.values()].flatMap((opened) => opened.liveness());
}

function openExecutionOf(subject: string, runKey: string): OpenExecution {
  const opened = openExecutions.get(runKey);
  if (!opened) throw new Error(`no open run for ${subject} in the workflow run ${runKey}`);
  return opened;
}

function withoutRound({ specId: _specId, runKey: _runKey, developerBehind: _behind, ...result }: Round): WorkflowResult {
  return result;
}

async function finish(runKey: string, opened: OpenExecution, result: EngineResult): Promise<WorkflowResult> {
  if (openExecutions.get(runKey) === opened) {
    openExecutions.delete(runKey);
    leadResults.delete(runKey);
  }
  return opened.end(result);
}

function stopAgentsAt(signal: AbortSignal, opened: OpenExecution): void {
  signal.addEventListener('abort', () => opened.stopAgents(), { once: true });
}

async function guarded<T>(runKey: string, opened: OpenExecution, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    await finish(runKey, opened, { status: 'failed', reason: errorText(error) });
    throw error;
  }
}

function claimStep(table: HostedStepTable<HostedRequest>) {
  return createStep({
    id: CLAIM_STEP_ID,
    description: 'Takes the lock for the spec, checks that no other run holds it, and resumes a suspended run',
    inputSchema: table.requestSchema,
    outputSchema: roundSchema,
    execute: async ({ inputData, bail, runId }) => {
      if (!hostSource) throw new Error('spec-run is not wired in this process');
      const request: HostedRequest = inputData;
      const opened = await (await hostSource()).open(request, runId);
      if (opened.kind === 'refused') throw new Error(opened.message);
      const { execution } = opened;
      openExecutions.set(runId, execution);
      try {
        const begun = await execution.begin();
        if (begun) return bail(await finish(runId, execution, begun));
      } catch (error) {
        await finish(runId, execution, { status: 'failed', reason: String(error) });
        throw error;
      }
      return { status: 'continue' as const, specId: table.subjectOf(request), runKey: runId };
    },
  });
}

function hostRefusal(step: HostStep): Error {
  return new Error(`the workflow host cannot build the ${step.kind} step ${step.id}`);
}

function singleStep(step: HostStep, roundIds: ReadonlySet<string>, table: HostedStepTable<HostedRequest>) {
  if (step.kind !== 'single' || roundIds.has(step.id) || !table.drives(step.id)) throw hostRefusal(step);
  const name = step.id;
  return createStep({
    id: name,
    description: `Runs the spec until the ${name} step is behind it`,
    inputSchema: roundSchema,
    outputSchema: roundSchema,
    execute: async ({ inputData, bail, mastra, tracingContext, abortSignal }) => {
      if (inputData.status !== 'continue') return bail(withoutRound(inputData));
      const { specId: subject, runKey } = inputData;
      const opened = openExecutionOf(subject, runKey);
      stopAgentsAt(abortSignal, opened);
      opened.observe({ mastra, tracingContext });
      const result = await guarded(runKey, opened, () => opened.drive(name));
      if (result.status === 'continue') return { status: 'continue' as const, specId: subject, runKey };
      return bail(await finish(runKey, opened, result));
    },
  });
}

function leadStep(id: string) {
  return createStep({
    id,
    description: "Runs the developer's step until its slices are due, and returns the slices still open",
    inputSchema: roundSchema,
    outputSchema: z.array(branchItemSchema),
    execute: async ({ inputData, mastra, tracingContext, abortSignal }) => {
      const { specId: subject, runKey } = inputData;
      const opened = openExecutionOf(subject, runKey);
      stopAgentsAt(abortSignal, opened);
      opened.observe({ mastra, tracingContext });
      const lead = await guarded(runKey, opened, () => opened.lead());
      if (lead.kind === 'ended') {
        leadResults.set(runKey, lead.end);
        return [];
      }
      leadResults.delete(runKey);
      return lead.branches.map((item): BranchItem => ({ specId: subject, runKey, name: item.name, title: item.title, concurrency: lead.concurrency }));
    },
  });
}

function branchStep(id: string) {
  return createStep({
    id,
    description: 'Runs one slice agent in its own worktree',
    inputSchema: branchItemSchema,
    outputSchema: branchEndSchema,
    execute: async ({ inputData, tracingContext, abortSignal }) => {
      const { specId: subject, runKey } = inputData;
      const opened = openExecutionOf(subject, runKey);
      stopAgentsAt(abortSignal, opened);
      const branchEnd = await guarded(runKey, opened, () => opened.branch({ name: inputData.name, title: inputData.title }, tracingContext));
      return { specId: subject, slice: branchEnd.name, kind: branchEnd.kind, ...(branchEnd.reason === undefined ? {} : { reason: branchEnd.reason }) };
    },
  });
}

function joinStep(id: string) {
  return createStep({
    id,
    description: "Ends the developer's round: stops at a suspended or failed slice, or else joins the slices",
    inputSchema: z.array(branchEndSchema),
    outputSchema: roundSchema,
    execute: async ({ inputData, getInitData, mastra, tracingContext }) => {
      const { specId: subject, runKey } = getInitData<Round>();
      const opened = openExecutionOf(subject, runKey);
      opened.observe({ mastra, tracingContext });
      const ends = inputData.map((branchEnd) => ({ name: branchEnd.slice, kind: branchEnd.kind, ...(branchEnd.reason === undefined ? {} : { reason: branchEnd.reason }) }));
      const result = leadResults.get(runKey) ?? (await guarded(runKey, opened, () => opened.join(ends)));
      if (result === undefined) return { status: 'continue' as const, specId: subject, runKey };
      if (result.status === 'continue') return { status: 'continue' as const, specId: subject, runKey, developerBehind: true };
      return { ...(await finish(runKey, opened, result)), specId: subject, runKey };
    },
  });
}

function roundHostSteps(step: HostStep): RoundHostSteps {
  if (step.kind !== 'repeat' || step.until !== `${step.id}-condition`) throw hostRefusal(step);
  const [lead, branch, join, ...rest] = step.steps;
  if (lead?.kind !== 'single' || branch?.kind !== 'per-item' || join?.kind !== 'single' || rest.length > 0) throw hostRefusal(step);
  return { id: step.id, lead: lead.id, branch: branch.id, join: join.id };
}

function roundStep(step: HostStep): RoundStep {
  const { id, lead, branch, join } = roundHostSteps(step);
  return createWorkflow({
    id,
    description: "Runs one round of the developer's step: the lead, its slices at once, then the join",
    inputSchema: roundSchema,
    outputSchema: roundSchema,
  })
    .then(leadStep(lead))
    .foreach(branchStep(branch), { concurrency: ({ inputData }) => (inputData as BranchItem[])[0]?.concurrency ?? 1 })
    .then(joinStep(join))
    .commit() as unknown as RoundStep;
}

async function roundEnded({ inputData }: { inputData: Round }): Promise<boolean> {
  return inputData.status !== 'continue' || inputData.developerBehind === true;
}

export function planWorkflow(plan: readonly HostStep[], table: HostedStepTable<HostedRequest>) {
  const [claim, ...steps] = plan;
  if (claim?.kind !== 'single' || claim.id !== CLAIM_STEP_ID) throw new Error(`the workflow host needs the ${CLAIM_STEP_ID} step first`);
  const claimed = createWorkflow({
    id: WORKFLOW_ID,
    description: 'Runs one spec from its current actor to close and the post-mortem',
    inputSchema: table.requestSchema,
    outputSchema: resultSchema,
    options: { autoRestartActiveRuns: false },
  }).then(claimStep(table));
  const roundIds = new Set(steps.filter((step) => step.kind === 'repeat').map((step) => step.id));
  return steps.reduce((flow, step) => (step.kind === 'repeat' ? flow.dountil(roundStep(step), roundEnded) : flow.then(singleStep(step, roundIds, table))), claimed).commit();
}

export const collectedWorkflow: CollectedWorkflow = { id: WORKFLOW_ID, liveness: openLiveness };

export async function workflowResult(mastra: Mastra, request: TracedRequest, repository: string): Promise<EngineResult> {
  const hosted = await mastra.getWorkflow(WORKFLOW_ID).createRun();
  const result = await startInSubjectTrace(hosted, request, repository);
  if (result.status === 'success') return result.result as EngineResult;
  if (result.status === 'failed') return { status: 'refused', message: result.error?.message ?? String(result.error) };
  return { status: 'failed', reason: `the workflow ended with ${result.status}` };
}
