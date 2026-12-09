import { createHash } from 'node:crypto';
import type { TracingOptions } from '@mastra/core/observability';

const TRACE_ID_LENGTH = 32;

export function subjectTraceId(specId: string, repository: string): string {
  return createHash('sha256').update(`spec-run trace of ${specId} in ${repository}`).digest('hex').slice(0, TRACE_ID_LENGTH);
}

export function subjectTracingOptions(specId: string, repository: string): TracingOptions {
  return { traceId: subjectTraceId(specId, repository) };
}

type StartableRun<Input, Result> = { start(options: { inputData: Input; tracingOptions?: TracingOptions }): Promise<Result> };

export function startInSubjectTrace<Input extends { specId: string }, Result>(run: StartableRun<Input, Result>, request: Input, repository: string): Promise<Result> {
  return run.start({ inputData: request, tracingOptions: subjectTracingOptions(request.specId, repository) });
}
