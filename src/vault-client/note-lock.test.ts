import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  NOTE_LOCK_STALE_MS,
  NOTE_LOCK_TRIES,
  NOTE_LOCK_WAIT_MS,
  type NoteLockPlace,
  noteLockPath,
  withNoteLock,
} from './note-lock.ts';
import { staleIdentity, takenOver } from '../folder-lock/folder-lock.ts';

const NOTE = 'Tickets/ZZ-1-a/04-developer.md';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function place(): NoteLockPlace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-lock-')));
  roots.push(root);
  return { folder: root, vault: 'Manager', waitMs: 5 };
}

function heldBy(lock: string, pid: number, owner: string): void {
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(pid));
  writeFileSync(join(lock, 'owner'), owner);
}

describe('note lock', () => {
  it('note lock: a waiter waits longer than the age limit, so a dead lock never fails every waiter', () => {
    expect(NOTE_LOCK_TRIES * NOTE_LOCK_WAIT_MS).toBeGreaterThan(NOTE_LOCK_STALE_MS);
  });

  it('note lock: a lock of a live process older than the age limit is taken over', async () => {
    const at = { ...place(), staleMs: 1000 };
    const lock = noteLockPath(at, NOTE);
    heldBy(lock, process.pid, 'hung');
    const old = new Date(Date.now() - 5000);
    utimesSync(lock, old, old);
    expect(await withNoteLock({ ...at, tries: 3 }, NOTE, async () => 'written')).toBe('written');
  });

  it('note lock: of two waiters that found one stale lock, the second does not take the fresh lock of the first', async () => {
    const at = place();
    const lock = noteLockPath(at, NOTE);
    heldBy(lock, 999999, 'dead');
    const seen = staleIdentity(lock, NOTE_LOCK_STALE_MS);
    expect(seen).toBeDefined();
    expect(takenOver(lock, seen ?? 0n)).toBe(true);
    heldBy(lock, process.pid, 'first');
    expect(takenOver(lock, seen ?? 0n)).toBe(false);
    expect(readFileSync(join(lock, 'owner'), 'utf8')).toBe('first');
  });

  it('note lock: a holder whose lock was taken over leaves the new lock in place', async () => {
    const at = place();
    const lock = noteLockPath(at, NOTE);
    await withNoteLock(at, NOTE, async () => {
      rmSync(lock, { recursive: true });
      heldBy(lock, process.pid, 'second');
    });
    expect(existsSync(lock)).toBe(true);
    expect(readFileSync(join(lock, 'owner'), 'utf8')).toBe('second');
  });
});
