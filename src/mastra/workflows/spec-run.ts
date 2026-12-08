import type { Mastra } from '@mastra/core';
import { createStep, createWorkflow, type DefaultEngineType, type Step } from '@mastra/core/workflows';
import { z } from 'zod';
import type { RunStep } from '../../flow-order/actor-order.ts';
import type { EngineResult, SliceRun } from './run-engine.ts';
import { beginRun, driveRun, endRun, openRun, type OpenedRun, type RunRequest, type RunWiring } from './run-session.ts';
import { errorText } from '../../lib/error-text/index.ts';
import type { LivenessRow } from '../../run-telemetry/collector-export.ts';
import { startInSpecTrace } from '../../run-telemetry/spec-trace.ts';
import { specIdSchema } from '../../processes/spec-flow/values/index.ts';

const requestSchema = z.object({
  specId: specIdSchema,
  kind: z.enum(['start', 'resume']).default('start'),
  auto: z.boolean().optional(),
  autonomy: z.string().optional(),
  acceptLines: z.boolean().optional(),
});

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

const sliceItemSchema = z.object({ specId: z.string(), runKey: z.string(), name: z.string(), title: z.string(), concurrency: z.number() });

type SliceItem = z.infer<typeof sliceItemSchema>;

const sliceRunSchema = z.object({
  specId: z.string(),
  slice: z.string(),
  kind: z.enum(['ended', 'suspended', 'failed']),
  reason: z.string().optional(),
});

const openRuns = new Map<string, OpenedRun>();
const leadResults = new Map<string, EngineResult>();
let wiringSource: (() => Promise<RunWiring>) | undefined;

export function useRunWiring(source: () => Promise<RunWiring>): void {
  wiringSource = source;
}

export function openRunLiveness(): LivenessRow[] {
  return [...openRuns.values()].flatMap((run) => run.control.liveness());
}

function openRunOf(specId: string, runKey: string): OpenedRun {
  const run = openRuns.get(runKey);
  if (!run) throw new Error(`no open run for ${specId} in the workflow run ${runKey}`);
  return run;
}

function withoutRound({ specId: _specId, runKey: _runKey, developerBehind: _behind, ...result }: Round): WorkflowResult {
  return result;
}

async function finish(runKey: string, run: OpenedRun, result: EngineResult): Promise<WorkflowResult> {
  if (openRuns.get(runKey) === run) {
    openRuns.delete(runKey);
    leadResults.delete(runKey);
  }
  return endRun(run, result);
}

function stopAgentsAt(signal: AbortSignal, run: OpenedRun): void {
  signal.addEventListener('abort', () => run.control.stopAgents(), { once: true });
}

async function guarded<T>(runKey: string, run: OpenedRun, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    await finish(runKey, run, { status: 'failed', reason: errorText(error) });
    throw error;
  }
}

const openStep = createStep({
  id: 'claim',
  description: 'Takes the lock for the spec, checks that no other run holds it, and resumes a suspended run',
  inputSchema: requestSchema,
  outputSchema: roundSchema,
  execute: async ({ inputData, bail, runId }) => {
    if (!wiringSource) throw new Error('spec-run is not wired in this process');
    const request: RunRequest = inputData;
    const opened = await openRun(await wiringSource(), request);
    if (opened.kind === 'refused') throw new Error(opened.message);
    openRuns.set(runId, opened.run);
    try {
      const begun = await beginRun(opened.run);
      if (begun) return bail(await finish(runId, opened.run, begun));
    } catch (error) {
      await finish(runId, opened.run, { status: 'failed', reason: String(error) });
      throw error;
    }
    return { status: 'continue' as const, specId: request.specId, runKey: runId };
  },
});

function actorStep(name: Exclude<RunStep, 'developer'>) {
  return createStep({
    id: name,
    description: `Runs the spec until the ${name} step is behind it`,
    inputSchema: roundSchema,
    outputSchema: roundSchema,
    execute: async ({ inputData, bail, mastra, tracingContext, abortSignal }) => {
      if (inputData.status !== 'continue') return bail(withoutRound(inputData));
      const { specId, runKey } = inputData;
      const run = openRunOf(specId, runKey);
      stopAgentsAt(abortSignal, run);
      run.control.observation = { mastra, tracingContext };
      const result = await guarded(runKey, run, () => driveRun(run, name));
      if (result.status === 'continue') return { status: 'continue' as const, specId, runKey };
      return bail(await finish(runKey, run, result));
    },
  });
}

const developerLeadStep = createStep({
  id: 'developer-lead',
  description: "Runs the developer's step until its slices are due, and returns the slices still open",
  inputSchema: roundSchema,
  outputSchema: z.array(sliceItemSchema),
  execute: async ({ inputData, mastra, tracingContext, abortSignal }) => {
    const { specId, runKey } = inputData;
    const run = openRunOf(specId, runKey);
    stopAgentsAt(abortSignal, run);
    run.control.observation = { mastra, tracingContext };
    const lead = await guarded(runKey, run, () => run.engine.developerLead());
    if (lead.kind === 'result') {
      leadResults.set(runKey, lead.result);
      return [];
    }
    leadResults.delete(runKey);
    return lead.slices.map((slice): SliceItem => ({ specId, runKey, name: slice.name, title: slice.title, concurrency: lead.concurrency }));
  },
});

const developerSliceStep = createStep({
  id: 'developer-slice',
  description: 'Runs one slice agent in its own worktree',
  inputSchema: sliceItemSchema,
  outputSchema: sliceRunSchema,
  execute: async ({ inputData, tracingContext, abortSignal }) => {
    const { specId, runKey } = inputData;
    const run = openRunOf(specId, runKey);
    stopAgentsAt(abortSignal, run);
    const sliceRun: SliceRun = await guarded(runKey, run, () => run.engine.runSlice({ name: inputData.name, title: inputData.title }, tracingContext));
    return { specId, ...sliceRun };
  },
});

const developerJoinStep = createStep({
  id: 'developer-join',
  description: "Ends the developer's round: stops at a suspended or failed slice, or else joins the slices",
  inputSchema: z.array(sliceRunSchema),
  outputSchema: roundSchema,
  execute: async ({ inputData, getInitData, mastra, tracingContext }) => {
    const { specId, runKey } = getInitData<Round>();
    const run = openRunOf(specId, runKey);
    run.control.observation = { mastra, tracingContext };
    const result = leadResults.get(runKey) ?? (await guarded(runKey, run, () => run.engine.developerJoin(inputData)));
    if (result === undefined) return { status: 'continue' as const, specId, runKey };
    if (result.status === 'continue') return { status: 'continue' as const, specId, runKey, developerBehind: true };
    return { ...(await finish(runKey, run, result)), specId, runKey };
  },
});

const developerRound = createWorkflow({
  id: 'developer',
  description: "Runs one round of the developer's step: the lead, its slices at once, then the join",
  inputSchema: roundSchema,
  outputSchema: roundSchema,
})
  .then(developerLeadStep)
  .foreach(developerSliceStep, { concurrency: ({ inputData }) => (inputData as SliceItem[])[0]?.concurrency ?? 1 })
  .then(developerJoinStep)
  .commit() as unknown as Step<'developer', unknown, Round, Round, unknown, unknown, DefaultEngineType>;

async function roundEnded({ inputData }: { inputData: Round }): Promise<boolean> {
  return inputData.status !== 'continue' || inputData.developerBehind === true;
}

export const specRun = createWorkflow({
  id: 'specRun',
  description: 'Runs one spec from its current actor to close and the post-mortem',
  inputSchema: requestSchema,
  outputSchema: resultSchema,
  options: { autoRestartActiveRuns: false },
})
  .then(openStep)
  .then(actorStep('analyst'))
  .then(actorStep('researcher'))
  .then(actorStep('architect'))
  .dountil(developerRound, roundEnded)
  .then(actorStep('qa'))
  .then(actorStep('close'))
  .then(actorStep('postmortem'))
  .commit();

export async function runSpecWorkflow(mastra: Mastra, request: RunRequest, repository: string): Promise<EngineResult> {
  const run = await mastra.getWorkflow('specRun').createRun();
  const result = await startInSpecTrace(run, request, repository);
  if (result.status === 'success') return result.result as EngineResult;
  if (result.status === 'failed') return { status: 'refused', message: result.error?.message ?? String(result.error) };
  return { status: 'failed', reason: `the workflow ended with ${result.status}` };
}
