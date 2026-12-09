import { type ExecutionClaims, executionClaims } from '../../core/process-engine/api/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { RUN_LOCK_POLICY, type RunSnapshot, runFields, runIdOf } from '../../processes/spec-flow/api/index.ts';
import type { ProcessObjects } from './process-objects.ts';

export type RunClaims = ExecutionClaims<RunSnapshot>;

export type ClaimObjects = Pick<ProcessObjects, 'registry' | 'locks' | 'clock'>;

export function runClaims(objects: ClaimObjects, stateFolder: string): RunClaims {
  const { registry, locks, clock } = objects;
  return executionClaims<RunSnapshot>({
    fields: runFields,
    registry,
    locks,
    policy: RUN_LOCK_POLICY,
    ownPid: process.pid,
    alive,
    lockFolder: stateFolder,
    newId: (specId) => runIdOf(specId, clock.now(), process.pid),
  });
}
