import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { lockReleased, lockTaken, staleIdentity, takenOver } from '../folder-lock/folder-lock.ts';

export type NoteLockPlace = {
  folder: string;
  vault: string;
  tries?: number;
  waitMs?: number;
  staleMs?: number;
};

export const NOTE_LOCK_TRIES = 4800;
export const NOTE_LOCK_WAIT_MS = 25;
export const NOTE_LOCK_STALE_MS = 60_000;

const held = new AsyncLocalStorage<ReadonlySet<string>>();

export class NoteLockTimeout extends Error {}

export function lockFolderOf(env: NodeJS.ProcessEnv): string {
  return env.SPEC_LOCK_DIR || join(env.HOME || homedir(), '.cache', 'spec-flow');
}

export function noteLockPath(place: NoteLockPlace, path: string): string {
  return join(place.folder, `notes-${place.vault}`, `${encodeURIComponent(path)}.lock`);
}

async function acquire(place: NoteLockPlace, lock: string, token: string): Promise<void> {
  const tries = place.tries ?? NOTE_LOCK_TRIES;
  const waitMs = place.waitMs ?? NOTE_LOCK_WAIT_MS;
  const staleMs = place.staleMs ?? NOTE_LOCK_STALE_MS;
  mkdirSync(join(lock, '..'), { recursive: true });
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    if (lockTaken(lock, token)) return;
    const stale = staleIdentity(lock, staleMs);
    if (stale !== undefined && takenOver(lock, stale)) continue;
    await sleep(waitMs);
  }
  throw new NoteLockTimeout(`the note lock ${lock} is held: tried ${tries} times`);
}

export async function withNoteLock<T>(place: NoteLockPlace, path: string, work: () => Promise<T>): Promise<T> {
  const lock = noteLockPath(place, path);
  const outer = held.getStore() ?? new Set<string>();
  if (outer.has(lock)) return work();
  const token = randomUUID();
  await acquire(place, lock, token);
  try {
    return await held.run(new Set([...outer, lock]), work);
  } finally {
    lockReleased(lock, token);
  }
}
