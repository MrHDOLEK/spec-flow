import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FolderLocks, type LockPolicy } from '../../lib/folder-lock/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { type ClaimedOpening, ExecutionOpening, type OpeningRefusal } from '../../core/process-engine/runtime/index.ts';
import { LIVE_RUNS, newRunId, type RunSnapshot, type RunStore } from './run-store.ts';

export type ClaimKind = 'start' | 'resume';

export type Claim = (ClaimedOpening<RunSnapshot> & { runId: string }) | { kind: 'refused'; message: string };

const claimPolicy: LockPolicy = {
  holderFile: 'inside',
  halfMadeMs: 10_000,
  liveHolderMs: Number.POSITIVE_INFINITY,
  strayOwnPid: 'dead',
  tries: 1,
  waitMs: 0,
  busy: (name) => new Error(`the run lock ${name} is held`),
};

export const RUN_OPENING = new ExecutionOpening<RunSnapshot>({
  fields: (snapshot) => ({ id: snapshot.runId, status: snapshot.status, pid: snapshot.pid }),
  registry: LIVE_RUNS,
  locks: new FolderLocks({ clock: new SystemClock(), alive, ownPid: process.pid }),
  policy: claimPolicy,
  ownPid: process.pid,
  alive,
});

export function runExists(specId: string): string {
  return `a run for ${specId} exists`;
}

export function refusalText(specId: string, refusal: OpeningRefusal): string {
  switch (refusal.kind) {
    case 'held':
      return runExists(specId);
    case 'resumable':
      return `${runExists(specId)}: ${refusal.status}. Run spec-run resume ${specId}.`;
    case 'nothing-to-resume':
      return `no suspended run for ${specId}. Run spec-run start ${specId}.`;
    case 'another-started':
      return `${runExists(specId)}: another run started. Run spec-run status ${specId}.`;
    case 'guard':
      return `${specId}: ${refusal.reason}`;
  }
}

export function madeRunLockFolder(stateFolder: string, specId: string): string {
  const locks = join(stateFolder, 'locks');
  mkdirSync(locks, { recursive: true });
  return join(locks, `${specId}.lock`);
}

export function runLockTaken(folder: string, token: string): boolean {
  return RUN_OPENING.take(folder, token);
}

export function runLockReleased(folder: string, token: string): void {
  RUN_OPENING.release(folder, token);
}

export async function claimRun(store: RunStore, stateFolder: string, specId: string, kind: ClaimKind): Promise<Claim> {
  const lockPath = madeRunLockFolder(stateFolder, specId);
  const answer = await RUN_OPENING.claim(store, { key: specId, lockPath, kind, newId: newRunId(specId) });
  return answer.kind === 'claimed' ? { ...answer, runId: answer.id } : { kind: 'refused', message: refusalText(specId, answer.refusal) };
}
