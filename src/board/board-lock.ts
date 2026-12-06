import { mkdirSync, rmdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BoardLockSettings } from '../flow-record/flow-context.ts';
import { FlowFailure } from '../flow-record/flow-failure.ts';

function stale(path: string, minutes: number): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > minutes * 60_000;
  } catch {
    return false;
  }
}

export async function boardLock(settings: BoardLockSettings): Promise<void> {
  mkdirSync(dirname(settings.path), { recursive: true });
  for (let attempt = 0; ; ) {
    try {
      mkdirSync(settings.path);
      return;
    } catch {
      if (stale(settings.path, settings.staleMinutes)) {
        try {
          rmdirSync(settings.path);
        } catch {}
        continue;
      }
      attempt += 1;
      if (attempt >= settings.tries) throw new FlowFailure(`the board is locked: ${settings.path}`);
      await sleep(settings.waitMs);
    }
  }
}

export function boardUnlock(settings: BoardLockSettings): void {
  try {
    rmdirSync(settings.path);
  } catch {}
}

export async function underBoardLock<T>(settings: BoardLockSettings, work: () => Promise<T>): Promise<T> {
  await boardLock(settings);
  try {
    return await work();
  } finally {
    boardUnlock(settings);
  }
}
