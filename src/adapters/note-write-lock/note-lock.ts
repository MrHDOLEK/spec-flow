import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FolderLocks, type LockPolicy } from '../../lib/folder-lock/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';

const noteLocks = new FolderLocks({ clock: new SystemClock(), alive, ownPid: process.pid });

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

function notePolicy(place: NoteLockPlace): LockPolicy {
  const tries = place.tries ?? NOTE_LOCK_TRIES;
  const staleMs = place.staleMs ?? NOTE_LOCK_STALE_MS;
  return {
    holderFile: 'inside',
    halfMadeMs: staleMs,
    liveHolderMs: staleMs,
    strayOwnPid: 'live',
    tries,
    waitMs: place.waitMs ?? NOTE_LOCK_WAIT_MS,
    busy: (lock) => new NoteLockTimeout(`the note lock ${lock} is held: tried ${tries} times`),
  };
}

export async function withNoteLock<T>(place: NoteLockPlace, path: string, work: () => Promise<T>): Promise<T> {
  const lock = noteLockPath(place, path);
  const outer = held.getStore() ?? new Set<string>();
  if (outer.has(lock)) return work();
  return noteLocks.hold(lock, notePolicy(place), randomUUID(), () => held.run(new Set([...outer, lock]), work));
}
