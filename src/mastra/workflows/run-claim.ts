import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lockHolder, lockReleased, lockTaken, staleIdentity, takenOver } from '../../lib/folder-lock/index.ts';
import { LIVE_RUNS, newRunId, readStatus, type RunSnapshot, type RunStore } from './run-store.ts';

export type ClaimKind = 'start' | 'resume';

export type Claim =
  | { kind: 'claimed'; runId: string; previous: RunSnapshot | undefined; release: () => void }
  | { kind: 'refused'; message: string };

const ANY_AGE = -1;
const HALF_MADE_LOCK_MS = 10_000;

export function runExists(specId: string): string {
  return `a run for ${specId} exists`;
}

export function madeRunLockFolder(stateFolder: string, specId: string): string {
  const locks = join(stateFolder, 'locks');
  mkdirSync(locks, { recursive: true });
  return join(locks, `${specId}.lock`);
}

function staleAfterMs(owner: number): number {
  if (owner === process.pid) return ANY_AGE;
  return Number.isNaN(owner) ? HALF_MADE_LOCK_MS : Number.POSITIVE_INFINITY;
}

function lockTakenOrTakenOver(folder: string, token: string): boolean {
  if (lockTaken(folder, token)) return true;
  const stale = staleIdentity(folder, staleAfterMs(lockHolder(folder)));
  return stale !== undefined && takenOver(folder, stale) && lockTaken(folder, token);
}

export function runLockTaken(folder: string, token: string): boolean {
  if (LIVE_RUNS.holds(folder) || !lockTakenOrTakenOver(folder, token)) return false;
  LIVE_RUNS.add(folder, token);
  return true;
}

export function runLockReleased(folder: string, token: string): void {
  LIVE_RUNS.remove(folder, token);
  if (lockHolder(folder) === process.pid) lockReleased(folder, token);
}

export async function claimRun(store: RunStore, stateFolder: string, specId: string, kind: ClaimKind): Promise<Claim> {
  const folder = madeRunLockFolder(stateFolder, specId);
  const previous = await store.latest(specId);
  const refused: Claim = { kind: 'refused', message: runExists(specId) };
  const status = previous ? readStatus(previous) : undefined;
  const runId = kind === 'resume' && previous ? previous.runId : newRunId(specId);
  if (!runLockTaken(folder, runId)) return refused;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    runLockReleased(folder, runId);
  };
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
  return { kind: 'claimed', runId, previous, release };
}
