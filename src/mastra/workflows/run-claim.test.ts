import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claimRun, runExists } from './run-claim.ts';
import { MemoryRunStore, newSnapshot, type RunSnapshot } from './run-store.ts';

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

class RowWrittenAfterFirstRead extends MemoryRunStore {
  readonly #written: RunSnapshot;
  #reads = 0;

  constructor(written: RunSnapshot) {
    super();
    this.#written = written;
  }

  override async latest(specId: string): Promise<RunSnapshot | undefined> {
    const row = await super.latest(specId);
    this.#reads += 1;
    if (this.#reads === 1) await this.put(this.#written);
    return row;
  }
}

async function claimed(store: MemoryRunStore, folder: string, specId: string) {
  const claim = await claimRun(store, folder, specId, 'start');
  if (claim.kind !== 'claimed') throw new Error(claim.message);
  releases.push(claim.release);
  return claim;
}

describe('claim', () => {
  it('claim: the same spec twice in one process is refused', async () => {
    const store = new MemoryRunStore();
    const folder = scratch();
    await claimed(store, folder, 'ZZ-1');
    expect(await claimRun(store, folder, 'ZZ-1', 'start')).toEqual({ kind: 'refused', message: runExists('ZZ-1') });
    expect(await claimRun(store, folder, 'ZZ-1', 'resume')).toEqual({ kind: 'refused', message: runExists('ZZ-1') });
    expect((await claimed(store, folder, 'ZZ-2')).kind).toBe('claimed');
  });

  it('claim: a refused resume keeps the lock of a running spec', async () => {
    const store = new MemoryRunStore();
    const folder = scratch();
    const first = await claimed(store, folder, 'ZZ-1');
    await store.put(newSnapshot('ZZ-1', false, first.runId));
    expect((await claimRun(store, folder, 'ZZ-1', 'resume')).kind).toBe('refused');
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: first.runId });
  });

  it('claim: release removes only its own lock', async () => {
    const store = new MemoryRunStore();
    const folder = scratch();
    const first = await claimed(store, folder, 'ZZ-1');
    first.release();
    expect(lockOf(folder, 'ZZ-1')).toBeUndefined();
    const second = await claimed(store, folder, 'ZZ-1');
    first.release();
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: second.runId });
  });

  it('claim: a half-made lock with no pid is taken over once it is old', async () => {
    const store = new MemoryRunStore();
    const folder = scratch();
    const lock = join(folder, 'locks', 'ZZ-1.lock');
    mkdirSync(lock, { recursive: true });
    expect((await claimRun(store, folder, 'ZZ-1', 'start')).kind).toBe('refused');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const claim = await claimed(store, folder, 'ZZ-1');
    expect(lockOf(folder, 'ZZ-1')).toEqual({ pid: String(process.pid), runId: claim.runId });
  });

  it('claim reads the row under the lock, so an abandon between the read and the lock refuses the resume', async () => {
    const suspended: RunSnapshot = { ...newSnapshot('ZZ-1', false), status: 'suspended' };
    const store = new RowWrittenAfterFirstRead({ ...suspended, status: 'ended' });
    const folder = scratch();
    await store.put(suspended);

    const claim = await claimRun(store, folder, 'ZZ-1', 'resume');
    if (claim.kind === 'claimed') releases.push(claim.release);

    expect(claim).toEqual({ kind: 'refused', message: 'no suspended run for ZZ-1. Run spec-run start ZZ-1.' });
  });

  it('claim refuses a resume when another run wrote its row between the read and the lock', async () => {
    const suspended: RunSnapshot = { ...newSnapshot('ZZ-1', false), status: 'suspended' };
    const store = new RowWrittenAfterFirstRead({ ...newSnapshot('ZZ-1', false, `${suspended.runId}-another`), status: 'failed' });
    const folder = scratch();
    await store.put(suspended);

    const claim = await claimRun(store, folder, 'ZZ-1', 'resume');
    if (claim.kind === 'claimed') releases.push(claim.release);

    expect(claim).toEqual({ kind: 'refused', message: 'a run for ZZ-1 exists: another run started. Run spec-run status ZZ-1.' });
  });

  it('claim: a lock of another live pid is refused at any age', async () => {
    const store = new MemoryRunStore();
    const folder = scratch();
    const lock = join(folder, 'locks', 'ZZ-1.lock');
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, 'pid'), String(process.ppid));
    writeFileSync(join(lock, 'owner'), 'ZZ-1-other-run');
    const old = new Date(Date.now() - 86_400_000);
    utimesSync(lock, old, old);

    const claim = await claimRun(store, folder, 'ZZ-1', 'start');

    expect({ claim, lock: lockOf(folder, 'ZZ-1') }).toEqual({
      claim: { kind: 'refused', message: runExists('ZZ-1') },
      lock: { pid: String(process.ppid), runId: 'ZZ-1-other-run' },
    });
  });
});
