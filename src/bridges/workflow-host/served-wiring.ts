import type { RunRow } from '../../core/process-engine/values/index.ts';
import { hangupHandler, type HostedHangupDecided, type HostedScopes, ServedExecutions, type ServedExecutionsOptions } from '../../core/process-engine/runtime/index.ts';
import type { EngineResult } from '../../mastra/workflows/run-engine.ts';
import { endRun, type OpenedRun, type RunWiring, type SpecParts } from '../../mastra/workflows/run-session.ts';
import { readStatus, type RunSnapshot, type RunStore } from '../../mastra/workflows/run-store.ts';

export type HostedParts = Omit<SpecParts, 'terminal'>;

export type HostedWorkflows = ServedExecutions<OpenedRun, HostedParts, EngineResult>;

export const NONE_OPEN = 'no run of this spec is open in the server';

const WORKFLOW_ENDED = 'the workflow run ended before its step closed the run';

const STAYS_IN_PROCESS = () => {};

const OPENED_SCOPES: HostedScopes<OpenedRun> = {
  subjectOf: (opened) => opened.request.specId,
  hostKeyOf: (opened) => opened.hostKey,
  hangupOf: (opened, decided) => hangupHandler(opened.control.hangupSteps(STAYS_IN_PROCESS, decided)),
  endFailed: async (opened) => {
    await endRun(opened, { status: 'failed', reason: WORKFLOW_ENDED });
  },
};

export function hostedWorkflows(options: Omit<ServedExecutionsOptions<OpenedRun, HostedParts>, 'scopes' | 'noneOpen'>): HostedWorkflows {
  return new ServedExecutions({ ...options, scopes: OPENED_SCOPES, noneOpen: NONE_OPEN });
}

export function servedWiring(served: HostedWorkflows, base: RunWiring, decided?: HostedHangupDecided): RunWiring {
  return {
    ...base,
    specParts: (specId) => {
      const { channel, parts } = served.opening(specId);
      return { terminal: channel, ...parts };
    },
    progress: (specId) => served.progressOf(specId, base.progress(specId)),
    onOpen: (opened) => served.opened(opened, decided),
    hostReserved: (hostKey) => served.reserved(hostKey),
  };
}

export async function storedRows(served: HostedWorkflows, store: RunStore): Promise<RunRow[]> {
  const latest = new Map<string, RunSnapshot>();
  for (const snapshot of await store.bySpec()) latest.set(snapshot.specId, snapshot);
  return [...latest.values()].map((snapshot) => {
    const stored: Omit<RunRow, 'meters' | 'openPrompts'> = { specId: snapshot.specId, runId: snapshot.runId, status: readStatus(snapshot) };
    if (snapshot.step) stored.step = snapshot.step;
    if (snapshot.stop) stored.stop = snapshot.stop;
    return served.rowOf(stored);
  });
}
