import { claimExecution, executionClaims, executionStoreOf, type ProcessEntry, type ProcessEntryParts } from '#engine/api';
import type { AgentRunner } from '#engine/io';
import { ExecutionScope } from '#engine/runtime';
import type { ExecutionStore, ExecutionStoreFactory } from '#engine/storage';
import type { AgentProfile, EngineResult, LaunchLevel } from '#engine/values';
import type { TestCommand } from '../io/index.ts';
import { CodingSteps } from '../operators/index.ts';
import { codingEnded } from '../reducers/index.ts';
import { CODING_LOCK_POLICY, CODING_ROUND_LIMIT, type CodingRunner, type CodingState, codingKeyOf, codingRefusalText, newCodingState } from '../values/index.ts';
import { coding } from './coding.definition.ts';

export type CodingParts = {
  readonly runners: Readonly<Record<CodingRunner, AgentRunner>>;
  readonly profiles: Readonly<Record<CodingRunner, AgentProfile>>;
  readonly tests: TestCommand;
  readonly folder: string;
  readonly launch: LaunchLevel;
  readonly alive: (pid: number) => boolean;
};

export function codingStoreOf(stores: ExecutionStoreFactory): ExecutionStore<CodingState> {
  return executionStoreOf(coding, stores);
}

async function codingSteps(task: string, parts: CodingParts, entry: ProcessEntryParts): Promise<EngineResult> {
  const store = codingStoreOf(entry.stores);
  const key = codingKeyOf(task);
  const claims = executionClaims<CodingState>({
    fields: (state) => state,
    registry: entry.registry,
    locks: entry.locks,
    policy: CODING_LOCK_POLICY,
    ownPid: entry.ownPid,
    alive: parts.alive,
    lockFolder: entry.stateFolder,
    newId: (claimed) => `${claimed}-${entry.clock.now().toString(36)}-${entry.ownPid}`,
  });
  const claim = await claimExecution(claims, store, key, 'start');
  if (claim.kind === 'refused') return { status: 'refused', message: codingRefusalText(key, claim.refusal) };
  const scope = await ExecutionScope.claimed(claim, newCodingState({ id: claim.id, key, task, pid: entry.ownPid }), (state) => store.save(state));
  try {
    await scope.save();
    const { runners, profiles, folder, launch, tests } = parts;
    const result = await new CodingSteps({ record: scope, turns: { runners, profiles, folder, launch }, tests, human: entry.human, roundLimit: CODING_ROUND_LIMIT, signal: entry.signal }).steps();
    scope.apply(codingEnded(result));
    await scope.save();
    return result;
  } finally {
    await scope.close();
  }
}

export function codingEntry(parts: CodingParts): ProcessEntry {
  return async (task, entry) => {
    if (!coding.subjectForm.holds(task)) return { status: 'refused', message: coding.subjectForm.refusal(task) };
    return codingSteps(task, parts, entry);
  };
}
