import { newSnapshot, type RunSnapshot, runIdOf } from '../processes/spec-flow/values/index.ts';

export function freshSnapshot(specId: string, auto: boolean, runId: string = runIdOf(specId, Date.now(), process.pid)): RunSnapshot {
  return newSnapshot(specId, auto, { runId, pid: process.pid, at: new Date().toISOString() });
}
