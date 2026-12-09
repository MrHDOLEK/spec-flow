import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claimExecution } from '../../core/process-engine/api/index.ts';
import type { RunStore } from '../../processes/spec-flow/storage/index.ts';
import { memoryRunStore } from '../../processes/spec-flow/storage/run-store.fixture.ts';
import { refusalText, runExists, type RunSnapshot } from '../../processes/spec-flow/values/index.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { processObjects, type RunClaims, runClaims } from './index.ts';

type ClaimKind = 'start' | 'resume';

type Claimed = { kind: 'claimed'; runId: string; release(): void };

type Claim = Claimed | { kind: 'refused'; message: string };

const folders: string[] = [];
const releases: Array<() => void> = [];

afterEach(() => {
  for (const release of releases.splice(0)) release();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-claim-'));
  folders.push(folder);
  return folder;
}

function lockOf(folder: string, specId: string): { pid: string; runId: string } | undefined {
  const lock = join(folder, 'locks', `${specId}.lock`);
  if (!existsSync(lock)) return undefined;
  return { pid: readFileSync(join(lock, 'pid'), 'utf8'), runId: readFileSync(join(lock, 'owner'), 'utf8') };
}

function rowWrittenAfterFirstRead(written: RunSnapshot): RunStore {
  const store = memoryRunStore();
  let reads = 0;
  return {
    latest: async (specId) => {
      const row = await store.latest(specId);
      reads += 1;
      if (reads === 1) await store.save(written);
      return row;
    },
    save: (snapshot) => store.save(snapshot),
    every: () => store.every(),
  };
}

async function claimRun(claims: RunClaims, store: RunStore, specId: string, kind: ClaimKind): Promise<Claim> {
  const answer = await claimExecution(claims, store, specId, kind);
  return answer.kind === 'claimed' ? { kind: 'claimed', runId: answer.id, release: answer.release } : { kind: 'refused', message: refusalText(specId, answer.refusal) };
}

async function claimed(claims: RunClaims, store: RunStore, specId: string): Promise<Claimed> {
  const claim = await claimRun(claims, store, specId, 'start');
  if (claim.kind !== 'claimed') throw new Error(claim.message);
  releases.push(claim.release);
  return claim;
}

describe('run claims', () => {
  it('claim: the same spec twice in one process is refused', async () => {
    const store = memoryRunStore();
    const claims = runClaims(processObjects(), scratch());
    await claimed(claims, store, 'ZZ-1');
    expect(await claimRun(claims, store, 'ZZ-1', 'start')).toEqual({ kind: 'refused', message: runExists('ZZ-1') });
    expect(await claimRun(claims, store, 'ZZ-1', 'resume')).toEqual({ kind: 'refused', message: runExists('ZZ-1') });
    expect((await claimed(claims, store, 'ZZ-2')).kind).toBe('claimed');
  });

  it('claim: a refused resume keeps the lock of a running spec', async () => {
    const store = memoryRunStore();
    const folder = scratch();
    const claims = runClaims(processObjects(), folder);
    const first = await claimed(claims, store, 'ZZ-1');
    await store.save(freshSnapshot('ZZ-1', false, first.runId));
    expect((await claimRun(claims, store, 'ZZ-1', 'resume')).kind).toBe('refused');
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: first.runId });
  });

  it('claim: release removes only its own lock', async () => {
    const store = memoryRunStore();
    const folder = scratch();
    const claims = runClaims(processObjects(), folder);
    const first = await claimed(claims, store, 'ZZ-1');
    first.release();
    expect(lockOf(folder, 'ZZ-1')).toBeUndefined();
    const second = await claimed(claims, store, 'ZZ-1');
    first.release();
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: second.runId });
  });

  it('claim: a half-made lock with no pid is taken over once it is old', async () => {
    const store = memoryRunStore();
    const folder = scratch();
    const claims = runClaims(processObjects(), folder);
    const lock = join(folder, 'locks', 'ZZ-1.lock');
    mkdirSync(lock, { recursive: true });
    expect((await claimRun(claims, store, 'ZZ-1', 'start')).kind).toBe('refused');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const claim = await claimed(claims, store, 'ZZ-1');
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: claim.runId });
  });

  it('claim reads the row under the lock, so an abandon between the read and the lock refuses the resume', async () => {
    const suspended: RunSnapshot = { ...freshSnapshot('ZZ-1', false), status: 'suspended' };
    const store = rowWrittenAfterFirstRead({ ...suspended, status: 'ended' });
    const claims = runClaims(processObjects(), scratch());
    await store.save(suspended);

    const claim = await claimRun(claims, store, 'ZZ-1', 'resume');
    if (claim.kind === 'claimed') releases.push(claim.release);

    expect(claim).toEqual({ kind: 'refused', message: 'no suspended run for ZZ-1. Run spec-run start ZZ-1.' });
  });

  it('claim refuses a resume when another run wrote its row between the read and the lock', async () => {
    const suspended: RunSnapshot = { ...freshSnapshot('ZZ-1', false), status: 'suspended' };
    const store = rowWrittenAfterFirstRead({ ...freshSnapshot('ZZ-1', false, `${suspended.runId}-another`), status: 'failed' });
    const claims = runClaims(processObjects(), scratch());
    await store.save(suspended);

    const claim = await claimRun(claims, store, 'ZZ-1', 'resume');
    if (claim.kind === 'claimed') releases.push(claim.release);

    expect(claim).toEqual({ kind: 'refused', message: 'a run for ZZ-1 exists: another run started. Run spec-run status ZZ-1.' });
  });

  it('claim: a lock of another live pid is refused at any age', async () => {
    const store = memoryRunStore();
    const folder = scratch();
    const claims = runClaims(processObjects(), folder);
    const lock = join(folder, 'locks', 'ZZ-1.lock');
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, 'pid'), String(process.ppid));
    writeFileSync(join(lock, 'owner'), 'ZZ-1-other-run');
    const old = new Date(Date.now() - 86_400_000);
    utimesSync(lock, old, old);

    const claim = await claimRun(claims, store, 'ZZ-1', 'start');

    expect({ claim, lock: lockOf(folder, 'ZZ-1') }).toEqual({
      claim: { kind: 'refused', message: runExists('ZZ-1') },
      lock: { pid: String(process.ppid), runId: 'ZZ-1-other-run' },
    });
  });
});
