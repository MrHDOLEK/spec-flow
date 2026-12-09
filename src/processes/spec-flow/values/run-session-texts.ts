export const SESSION_FLOW = 'this spec runs in the session flow';

export const WORKFLOW_ENDED = 'the workflow run ended before its step closed the run';

export function unreservedHost(specId: string, hostKey: string | undefined): string {
  return `${specId}: the workflow run ${hostKey ?? 'without an id'} did not start through start-async`;
}

export function sessionFlowRefusal(specId: string, mode: string): string {
  return `${specId}: ${SESSION_FLOW} (mode: ${mode || 'session'})`;
}

export function notAStepText(specId: string, step: string): string {
  return `${specId}: ${step} is not a step of the spec flow`;
}
