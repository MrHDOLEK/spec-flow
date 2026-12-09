import type { ExecutionStore, ExecutionStoreFactory, StateCodec } from '../../../core/process-engine/storage/index.ts';
import type { AskedQuestion } from '../../../core/process-engine/values/index.ts';
import { type RunSnapshot, SPEC_RUN_TABLE, withEngineKeys, withStoredKeys } from '../values/index.ts';

export type RunStore = ExecutionStore<RunSnapshot>;

function withQuestionKeys(snapshot: RunSnapshot, rename: (value: unknown) => unknown): RunSnapshot {
  if (!Array.isArray(snapshot.queue)) return snapshot;
  return { ...snapshot, queue: snapshot.queue.map((prompt) => (prompt.kind === 'question' ? { ...prompt, questions: rename(prompt.questions) as AskedQuestion[] } : prompt)) };
}

const runSnapshotCodec: StateCodec<RunSnapshot> = {
  encode: (snapshot) => ({ id: snapshot.runId, key: snapshot.specId, status: snapshot.status, pid: snapshot.pid, data: JSON.stringify(withQuestionKeys(snapshot, withStoredKeys)) }),
  decode: (data) => withQuestionKeys(JSON.parse(data) as RunSnapshot, withEngineKeys),
};

export function runStoreOf(stores: ExecutionStoreFactory): RunStore {
  return stores.open(SPEC_RUN_TABLE, runSnapshotCodec);
}
