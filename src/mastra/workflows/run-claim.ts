import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FolderLocks, type LockPolicy } from '../../lib/folder-lock/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { LIVE_RUNS, newRunId, readStatus, type RunSnapshot, type RunStatus, type RunStore } from './run-store.ts';

const claimLocks = new FolderLocks({ clock: new SystemClock(), alive, ownPid: process.pid });

export type ClaimKind = 'start' | 'resume';

export type Claim =
  | { kind: 'claimed'; runId: string; previous: RunSnapshot | undefined; release: () => void }
  | { kind: 'refused'; message: string };

const claimPolicy: LockPolicy = {
  holderFile: 'inside',
  halfMadeMs: 10_000,
  liveHolderMs: Number.POSITIVE_INFINITY,
  strayOwnPid: 'dead',
  tries: 1,
  waitMs: 0,
  busy: (name) => new Error(`the run lock ${name} is held`),
};

export function runExists(specId: string): string {
  return `a run for ${specId} exists`;
}

export function madeRunLockFolder(stateFolder: string, specId: string): string {
  const locks = join(stateFolder, 'locks');
  mkdirSync(locks, { recursive: true });
  return join(locks, `${specId}.lock`);
}

export function runLockTaken(folder: string, token: string): boolean {
  if (LIVE_RUNS.holds(folder) || !claimLocks.tryTake(folder, claimPolicy, token)) return false;
  LIVE_RUNS.add(folder, token);
  return true;
}

export function runLockReleased(folder: string, token: string): void {
  LIVE_RUNS.remove(folder, token);
  claimLocks.release(folder, token);
}

function sameRow(seen: RunSnapshot | undefined, now: RunSnapshot | undefined): boolean {
  return seen?.runId === now?.runId && seen?.status === now?.status;
}

export async function claimRun(store: RunStore, stateFolder: string, specId: string, kind: ClaimKind): Promise<Claim> {
  const folder = madeRunLockFolder(stateFolder, specId);
  const seen = await store.latest(specId);
  const refused: Claim = { kind: 'refused', message: runExists(specId) };
  const seenStatus = seen ? readStatus(seen) : undefined;
  const runId = kind === 'resume' && seen ? seen.runId : newRunId(specId);
  if (!runLockTaken(folder, runId)) return refused;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    runLockReleased(folder, runId);
  };
  const previous = await store.latest(specId);
  const status: RunStatus | undefined = sameRow(seen, previous) ? seenStatus : previous && readStatus(previous);
  if (status === 'running') {
    release();
    return refused;
  }
  if (kind === 'start' && (status === 'suspended' || status === 'interrupted')) {
    release();
    return { kind: 'refused', message: `${runExists(specId)}: ${status}. Run spec-run resume ${specId}.` };
  }
  if (kind === 'resume' && status !== 'suspended' && status !== 'interrupted' && status !== 'failed') {
    release();
    return { kind: 'refused', message: `no suspended run for ${specId}. Run spec-run start ${specId}.` };
  }
  if (kind === 'resume' && previous?.runId !== runId) {
    release();
    return { kind: 'refused', message: `${runExists(specId)}: another run started. Run spec-run status ${specId}.` };
  }
  return { kind: 'claimed', runId, previous, release };
}
