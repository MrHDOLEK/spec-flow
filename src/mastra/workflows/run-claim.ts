import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lockOwner, lockReleased, lockTaken, staleIdentity, takenOver } from '../../folder-lock/folder-lock.ts';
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

function lockFolder(stateFolder: string, specId: string): string {
  return join(stateFolder, 'locks', `${specId}.lock`);
}

function staleAfterMs(owner: number): number {
  if (owner === process.pid) return ANY_AGE;
  return Number.isNaN(owner) ? HALF_MADE_LOCK_MS : Number.POSITIVE_INFINITY;
}

function takeLock(folder: string, runId: string): boolean {
  if (lockTaken(folder, runId)) return true;
  const stale = staleIdentity(folder, staleAfterMs(lockOwner(folder)));
  return stale !== undefined && takenOver(folder, stale) && lockTaken(folder, runId);
}

export async function claimRun(store: RunStore, stateFolder: string, specId: string, kind: ClaimKind): Promise<Claim> {
  mkdirSync(join(stateFolder, 'locks'), { recursive: true });
  const folder = lockFolder(stateFolder, specId);
  const previous = await store.latest(specId);
  const refused: Claim = { kind: 'refused', message: runExists(specId) };
  if (LIVE_RUNS.holds(folder)) return refused;
  const status = previous ? readStatus(previous) : undefined;
  const runId = kind === 'resume' && previous ? previous.runId : newRunId(specId);
  if (!takeLock(folder, runId)) return refused;
  LIVE_RUNS.add(folder, runId);
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    LIVE_RUNS.remove(folder, runId);
    if (lockOwner(folder) === process.pid) lockReleased(folder, runId);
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
