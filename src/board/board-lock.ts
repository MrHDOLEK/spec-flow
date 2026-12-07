import { randomUUID } from 'node:crypto';
import { type LockPolicy, systemLocks } from '../lib/folder-lock/index.ts';
import type { BoardLockSettings } from '../flow-record/flow-context.ts';
import { FlowFailure } from '../flow-record/flow-failure.ts';

function boardPolicy(settings: BoardLockSettings): LockPolicy {
  const staleMs = settings.staleMinutes * 60_000;
  return {
    holderFile: 'beside',
    halfMadeMs: staleMs,
    liveHolderMs: staleMs,
    strayOwnPid: 'live',
    tries: settings.tries,
    waitMs: settings.waitMs,
    busy: (path) => new FlowFailure(`the board is locked: ${path}`),
  };
}

export function underBoardLock<T>(settings: BoardLockSettings, work: () => Promise<T>): Promise<T> {
  const token = randomUUID();
  return systemLocks.hold(settings.path, boardPolicy(settings), token, work);
}
